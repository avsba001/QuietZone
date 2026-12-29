import {
  createChannel, deleteChannel, editChannel, listChannels, listClients, moveChannel, moveClient,
} from '@honeybbq/teamspeak'
import { QueryClient, tcpQuery } from '@honeybbq/teamspeak/query'
import { setTimeout as delay } from 'node:timers/promises'

const timeout = () => AbortSignal.timeout(15_000)

function pacedQuery ({ minIntervalMs = 400, retries = 2 } = {}) {
  let nextAt = 0
  return next => async (line, options) => {
    for (let attempt = 0; ; attempt++) {
      const waitMs = nextAt - Date.now()
      if (waitMs > 0) await delay(waitMs)
      nextAt = Date.now() + minIntervalMs
      try {
        return await next(line, options)
      } catch (error) {
        if (error?.code === 524 && attempt < retries) {
          const match = /wait (\d+) seconds/.exec(error.extraMessage || '')
          const wait = match ? Number(match[1]) * 1000 : null
          if (wait && wait <= 30_000) {
            nextAt = Date.now() + wait + 250
            await delay(wait + 250)
            continue
          }
        }
        throw error
      }
    }
  }
}

export class TeamspeakQuery {
  constructor ({ host = '127.0.0.1', port = 10011, username = 'serveradmin', password, serverId = 1 }) {
    if (!password) throw new Error('TS3 query password is required')
    this.host = host
    this.port = Number(port)
    this.username = username
    this.password = password
    this.serverId = serverId
    this.client = null
  }

  async connect () {
    if (this.client) return
    const client = new QueryClient({
      transport: tcpQuery({ host: this.host, port: this.port, login: { name: this.username, password: this.password } }),
      server: { id: this.serverId },
      lineMiddleware: [pacedQuery()],
    })
    await client.connect({ signal: timeout() })
    this.client = client
  }

  async channels () {
    await this.connect()
    return (await listChannels(this.client)).map(channel => ({
      ...channel,
      id: Number(channel.id),
      parentID: Number(channel.parentID),
      order: Number(channel.order),
    }))
  }

  async clients () {
    await this.connect()
    return (await listClients(this.client, { uid: true })).map(client => ({
      ...client,
      id: Number(client.id),
      channelID: Number(client.channelID),
      databaseID: Number(client.databaseID),
    }))
  }

  async createChannel (options) {
    await this.connect()
    return Number(await createChannel(this.client, { ...options, parentID: options.parentID || undefined }))
  }

  async editChannel (id, settings) {
    await this.connect()
    await editChannel(this.client, id, settings)
  }

  async moveChannel (id, parentID, options = {}) {
    await this.connect()
    await moveChannel(this.client, id, parentID || 0, options)
  }

  async deleteChannel (id, options = {}) {
    await this.connect()
    await deleteChannel(this.client, id, options)
  }

  async moveClient (clientID, channelID) {
    await this.connect()
    await moveClient(this.client, clientID, channelID)
  }

  async close () {
    const client = this.client
    this.client = null
    if (client) await client.disconnect().catch(() => {})
  }
}
