import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const number = value => Number(value)

export class ChannelSync {
  constructor ({ query, mapFile, log = console }) {
    this.query = query
    this.mapFile = mapFile
    this.log = log
    this.mapping = new Map()
    this.channelMap = new Map()
    this.ts3Channels = []
    this.defaultChannelID = undefined
    this.loaded = false
  }

  #loadMap () {
    if (this.loaded) return
    this.loaded = true
    if (!this.mapFile || !existsSync(this.mapFile)) return
    const parsed = JSON.parse(readFileSync(this.mapFile, 'utf8'))
    const entries = parsed?.channels && typeof parsed.channels === 'object' ? parsed.channels : parsed
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('invalid TS3 channel map')
    for (const [qzId, ts3Id] of Object.entries(entries)) {
      const q = number(qzId)
      const t = number(ts3Id)
      if (Number.isInteger(q) && Number.isInteger(t)) this.mapping.set(q, t)
    }
  }

  async #saveMap () {
    if (!this.mapFile) return
    mkdirSync(dirname(this.mapFile), { recursive: true })
    const temporary = this.mapFile + '.tmp'
    const channels = Object.fromEntries([...this.mapping].sort((a, b) => a[0] - b[0]))
    writeFileSync(temporary, JSON.stringify({ version: 1, channels }, null, 2) + '\n', { mode: 0o600 })
    renameSync(temporary, this.mapFile)
  }

  async syncChannels (qzChannels) {
    await this.query.connect()
    this.#loadMap()
    let ts3 = (await this.query.channels()).map(channel => ({
      ...channel,
      id: number(channel.id),
      parentID: number(channel.parentID),
      order: number(channel.order),
    }))
    let changed = false
    const qzById = new Map(qzChannels.map(channel => [number(channel.id), channel]))
    const eligible = qzChannels
      .filter(channel => !channel.locked)
      .map(channel => ({ ...channel, id: number(channel.id), parent: channel.parent ? number(channel.parent) : 0 }))
    const eligibleById = new Map(eligible.map(channel => [channel.id, channel]))

    const oldMapping = new Map(this.mapping)
    for (const [qzId, ts3Id] of oldMapping) {
      const qz = qzById.get(qzId)
      if (!qz || qz.locked || !ts3.some(channel => channel.id === ts3Id)) {
        this.mapping.delete(qzId)
        changed = true
      }
    }

    const stillMapped = new Set(this.mapping.values())
    const orphanIds = [...new Set(oldMapping.values())].filter(id => !stillMapped.has(id))
    for (const id of orphanIds) {
      const channel = ts3.find(item => item.id === id)
      if (!channel || channel.isDefault) continue
      await this.query.deleteChannel(id, { force: true })
      ts3 = ts3.filter(item => item.id !== id)
      changed = true
    }

    const parentOf = channel => (channel.parent && eligibleById.has(channel.parent) ? channel.parent : 0)
    const depthOf = channel => {
      let depth = 0
      let parent = channel.parent
      const seen = new Set()
      while (parent && eligibleById.has(parent) && !seen.has(parent)) {
        seen.add(parent)
        depth++
        parent = eligibleById.get(parent).parent
      }
      return depth
    }
    const orderIndex = new Map(qzChannels.map((channel, index) => [number(channel.id), index]))
    const ordered = [...eligible].sort((a, b) =>
      depthOf(a) - depthOf(b) || (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0))
    const previousSibling = new Map()
    const lastByParent = new Map()
    for (const channel of eligible) {
      const parent = parentOf(channel)
      previousSibling.set(channel.id, lastByParent.get(parent) ?? 0)
      lastByParent.set(parent, channel.id)
    }

    for (const channel of ordered) {
      const parentQz = parentOf(channel)
      const parentTs3 = this.mapping.get(parentQz) ?? 0
      let ts3Id = this.mapping.get(channel.id)
      if (!ts3Id && channel.id === 1) {
        const used = new Set(this.mapping.values())
        const candidate = ts3.find(item => item.isDefault && !used.has(item.id)) ||
          ts3.find(item => item.parentID === 0 && item.name === 'Default Channel' && !used.has(item.id))
        if (candidate) {
          ts3Id = candidate.id
          this.mapping.set(channel.id, ts3Id)
          changed = true
        }
      }
      const previousQz = previousSibling.get(channel.id) ?? 0
      const targetOrder = previousQz ? (this.mapping.get(previousQz) ?? 0) : 0
      if (!ts3Id) {
        const created = number(await this.query.createChannel({
          name: channel.name,
          parentID: parentTs3 || undefined,
          order: targetOrder,
          isPermanent: true,
        }))
        ts3Id = created
        this.mapping.set(channel.id, ts3Id)
        ts3.push({ id: ts3Id, parentID: parentTs3, name: channel.name, order: targetOrder, isDefault: false, hasPassword: false })
        changed = true
      }
      const current = ts3.find(item => item.id === ts3Id)
      if (!current) {
        this.mapping.delete(channel.id)
        changed = true
        continue
      }
      if (current.name !== channel.name) {
        await this.query.editChannel(ts3Id, { name: channel.name })
        current.name = channel.name
        changed = true
      }
      if (current.parentID !== parentTs3 || current.order !== targetOrder) {
        await this.query.moveChannel(ts3Id, parentTs3, { order: targetOrder })
        current.parentID = parentTs3
        current.order = targetOrder
        changed = true
      }
    }

    if (changed) await this.#saveMap()
    this.channelMap = new Map(this.mapping)
    this.ts3Channels = ts3
    this.defaultChannelID = ts3.find(channel => channel.isDefault)?.id
    return new Map(this.mapping)
  }

  async clients () {
    return await this.query.clients()
  }

  async moveClient (clientID, ts3ChannelID) {
    await this.query.moveClient(clientID, ts3ChannelID)
  }
}
