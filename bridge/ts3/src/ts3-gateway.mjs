import { ClientType, UIDAlgorithm } from '@honeybbq/teamspeak'
import { Client } from '@honeybbq/teamspeak/client'
import { bridgeNickname } from './names.mjs'

const timeout = () => AbortSignal.timeout(15_000)
// TS3 voice identities reconnect after a server restart instead of leaving the
// bridge with dead clients. Start slow with jitter so several bridged web members
// do not reconnect in one burst and trigger the server's antiflood ban (3329).
const reconnect = { backoff: { initialDelayMs: 4_000, maxDelayMs: 60_000, factor: 2, jitter: 0.3, maxAttempts: 0 } }

export class TeamspeakGateway {
  constructor ({ address, identityStore, serverPassword = '', defaultChannel = '' }) {
    this.address = address
    this.identityStore = identityStore
    this.serverPassword = serverPassword
    this.defaultChannel = defaultChannel
  }

  async connectWeb (memberId, name) {
    const client = new Client(this.identityStore.getOrCreate(memberId), this.address, bridgeNickname(name), {
      ...(this.serverPassword ? { serverPassword: this.serverPassword } : {}),
      ...(this.defaultChannel ? { defaultChannel: this.defaultChannel } : {}),
      reconnect,
    })
    try {
      await client.connect({ signal: timeout() })
      await client.view.whenReady({ signal: timeout() })
    } catch (error) {
      await client.disconnect().catch(() => {})
      throw error
    }
    const handle = {
      memberId,
      name,
      client,
      get clientID () { return client.clientID },
      get uid () { return client.uid },
    }
    return handle
  }

  uidFor (memberId) {
    return this.identityStore.getOrCreate(memberId).uid(UIDAlgorithm.SHA1)
  }

  async disconnectWeb (handle) {
    await handle.client.disconnect().catch(() => {})
  }

  async roster (handles) {
    if (handles.length === 0) return []
    const view = handles[0].client.view
    const channelID = handles[0].client.channelID
    return view.clientsIn(channelID).filter(entry => entry.type === ClientType.Voice)
  }
}
