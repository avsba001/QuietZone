import { memberIdForTs3, bridgeNickname } from './names.mjs'
import { ClientType } from '@honeybbq/teamspeak'

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function virtualMembers (entries, ownClientIds, channel) {
  const out = []
  const seen = new Set()
  for (const entry of entries) {
    const clientID = entry.clientID ?? entry.id
    if (ownClientIds.has(clientID)) continue
    const id = memberIdForTs3(entry.uid || entry.databaseID || clientID)
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, name: bridgeNickname(entry.name ?? entry.nickname), channel })
  }
  return out
}

export function virtualMembersByChannel (entries, ownClientIds, ownUids, channelByTs3) {
  const out = []
  const seen = new Set()
  for (const entry of entries) {
    if (entry.type !== undefined && entry.type !== ClientType.Voice) continue
    const clientID = entry.clientID ?? entry.id
    if (ownClientIds.has(clientID)) continue
    if (entry.uid && ownUids.has(entry.uid)) continue
    const channel = channelByTs3.get(Number(entry.channelID))
    if (!channel) continue
    const id = memberIdForTs3(entry.uid || entry.databaseID || clientID)
    if (seen.has(id)) continue
    seen.add(id)
    out.push({ id, name: bridgeNickname(entry.nickname ?? entry.name), channel })
  }
  return out
}

export class PresenceBridge {
  constructor ({
    quietzone, gateway, channelId, channelSync = null, connectDelayMs = 800, sleep = defaultSleep, log = console,
    connectRetryMs = 8000, maxConnectRetryMs = 60000, now = () => Date.now(),
  }) {
    this.quietzone = quietzone
    this.gateway = gateway
    this.channelId = channelId
    this.channelSync = channelSync
    this.channelMap = null
    this.activeChannels = channelSync ? [] : [channelId]
    this.channelSignature = ''
    this.nextChannelRefreshAt = 0
    this.connectDelayMs = connectDelayMs
    this.sleep = sleep
    this.log = log
    this.connectRetryMs = connectRetryMs
    this.maxConnectRetryMs = maxConnectRetryMs
    this.now = now
    this.connectRetryAt = 0
    this.connectRetryCount = 0
    this.clients = new Map()
    this.knownOwnUids = new Set()
    this.lastTs3Clients = null
    this.virtualMembers = []
    this.nativeByClientID = new Map()
    this.afterTick = null
  }

  async tick () {
    const snapshot = await this.quietzone.snapshot()
    if (this.channelSync) return await this.tickChannels(snapshot)
    const desired = new Map(
      snapshot.members
        .filter(member => !member.bridge && member.channel === this.channelId)
        .map(member => [member.id, member]),
    )

    for (const [id, handle] of [...this.clients]) {
      if (desired.has(id)) continue
      await this.gateway.disconnectWeb(handle)
      this.clients.delete(id)
    }
    this.activeChannels = [this.channelId]

    for (const [id, member] of desired) {
      if (this.clients.has(id)) continue
      // TS3 answers repeated connection attempts with a flood ban (3329).
      // Back off globally after a failed connect instead of retrying every tick.
      if (this.now() < this.connectRetryAt) continue
      try {
        const handle = await this.gateway.connectWeb(id, member.name)
        handle.channel = this.channelId
        this.clients.set(id, handle)
        this.connectRetryCount = 0
        this.connectRetryAt = 0
        if (this.connectDelayMs > 0) await this.sleep(this.connectDelayMs)
      } catch (error) {
        const delay = Math.min(this.connectRetryMs * (2 ** this.connectRetryCount), this.maxConnectRetryMs)
        this.connectRetryCount++
        this.connectRetryAt = this.now() + delay
        throw error
      }
    }

    const ownClientIds = new Set()
    for (const handle of this.clients.values()) {
      if (handle.clientID !== undefined) ownClientIds.add(handle.clientID)
    }
    const entries = await this.gateway.roster([...this.clients.values()])
    const virtual = virtualMembers(entries, ownClientIds, this.channelId)
    this.virtualMembers = virtual
    this.nativeByClientID = new Map()
    for (const entry of entries) {
      const clientID = entry.clientID ?? entry.id
      if (ownClientIds.has(clientID)) continue
      this.nativeByClientID.set(clientID, memberIdForTs3(entry.uid || entry.databaseID || clientID))
    }
    await this.quietzone.replaceBridgeMembers(virtual)
    if (this.afterTick) await this.afterTick(this)
    return { webMembers: this.clients.size, ts3Members: virtual.length }
  }

  async tickChannels (snapshot) {
    const signature = JSON.stringify(snapshot.channels.map(channel => [channel.id, channel.parent, channel.name, channel.locked]))
    const refresh = signature !== this.channelSignature || !this.channelMap || this.now() >= this.nextChannelRefreshAt
    let channelMap = this.channelMap
    if (refresh) {
      channelMap = await this.channelSync.syncChannels(snapshot.channels)
      this.channelSignature = signature
      this.nextChannelRefreshAt = this.now() + 10_000
    }
    const eligible = new Map(
      snapshot.channels
        .filter(channel => !channel.locked && channelMap.has(channel.id))
        .map(channel => [channel.id, channel]),
    )
    const desired = new Map(
      snapshot.members
        .filter(member => !member.bridge && eligible.has(member.channel))
        .map(member => [member.id, member]),
    )
    const expectedOwnUids = new Map()
    if (typeof this.gateway.uidFor === 'function') {
      for (const id of desired.keys()) {
        const uid = this.gateway.uidFor(id)
        if (uid) {
          expectedOwnUids.set(id, uid)
          this.knownOwnUids.add(uid)
        }
      }
    }

    for (const [id, handle] of [...this.clients]) {
      if (desired.has(id)) continue
      await this.gateway.disconnectWeb(handle)
      this.clients.delete(id)
    }

    if ([...desired.keys()].some(id => !this.clients.has(id)) && this.lastTs3Clients === null) {
      this.lastTs3Clients = await this.channelSync.clients()
    }

    for (const [id, member] of desired) {
      const target = channelMap.get(member.channel)
      let handle = this.clients.get(id)
      if (handle) {
        if (handle.ts3Channel !== target) {
          await this.channelSync.moveClient(handle.clientID, target)
          handle.ts3Channel = target
        }
        handle.channel = member.channel
        continue
      }
      if (this.now() < this.connectRetryAt) continue
      const expectedUid = expectedOwnUids.get(id)
      if (expectedUid && this.lastTs3Clients?.some(client =>
        (client.type === undefined || client.type === ClientType.Voice) && client.uid === expectedUid)) {
        // A crashed bridge process can leave a TS3 ghost client with our
        // identity. Connecting again is rejected with 521 and repeated tries
        // trigger a flood ban; wait for the ghost to time out first.
        continue
      }
      try {
        handle = await this.gateway.connectWeb(id, member.name)
        const defaultId = this.channelSync.defaultChannelID
        handle.channel = member.channel
        handle.ts3Channel = defaultId
        this.clients.set(id, handle)
        if (defaultId !== target) {
          await this.channelSync.moveClient(handle.clientID, target)
          handle.ts3Channel = target
        }
        this.connectRetryCount = 0
        this.connectRetryAt = 0
        if (this.connectDelayMs > 0) await this.sleep(this.connectDelayMs)
      } catch (error) {
        const delay = Math.min(this.connectRetryMs * (2 ** this.connectRetryCount), this.maxConnectRetryMs)
        this.connectRetryCount++
        this.connectRetryAt = this.now() + delay
        throw error
      }
    }

    this.channelMap = new Map(channelMap)
    this.activeChannels = [...channelMap.keys()].sort((a, b) => a - b)
    const ownClientIds = new Set()
    const ownUids = new Set(this.knownOwnUids)
    for (const handle of this.clients.values()) {
      if (handle.clientID !== undefined) ownClientIds.add(handle.clientID)
      if (handle.uid) {
        ownUids.add(handle.uid)
        this.knownOwnUids.add(handle.uid)
      }
    }
    const entries = await this.channelSync.clients()
    this.lastTs3Clients = entries
    const channelByTs3 = new Map([...channelMap].map(([qzChannel, ts3Channel]) => [ts3Channel, qzChannel]))
    const virtual = virtualMembersByChannel(entries, ownClientIds, ownUids, channelByTs3)
    this.virtualMembers = virtual
    this.nativeByClientID = new Map()
    for (const entry of entries) {
      if (entry.type !== undefined && entry.type !== ClientType.Voice) continue
      const clientID = entry.clientID ?? entry.id
      if (ownClientIds.has(clientID) || (entry.uid && ownUids.has(entry.uid))) continue
      if (!channelByTs3.has(Number(entry.channelID))) continue
      this.nativeByClientID.set(clientID, memberIdForTs3(entry.uid || entry.databaseID || clientID))
    }
    await this.quietzone.replaceBridgeMembers(virtual)
    if (this.afterTick) await this.afterTick(this)
    return { webMembers: this.clients.size, ts3Members: virtual.length }
  }

  async run (signal, intervalMs = 1000) {
    while (!signal.aborted) {
      try {
        await this.tick()
      } catch (error) {
        this.log.error('TS3 bridge tick failed:', error?.message || error)
      }
      if (signal.aborted) break
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
        const timer = setTimeout(finish, intervalMs)
        signal.addEventListener('abort', finish, { once: true })
      })
    }
  }

  async stop () {
    const handles = [...this.clients.values()]
    this.clients.clear()
    for (const handle of handles) await this.gateway.disconnectWeb(handle)
    this.virtualMembers = []
    this.nativeByClientID.clear()
    await this.quietzone.replaceBridgeMembers([])
  }
}
