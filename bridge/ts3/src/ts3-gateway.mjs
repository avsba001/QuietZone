import { ClientType, UIDAlgorithm } from '@honeybbq/teamspeak'
import { Client } from '@honeybbq/teamspeak/client'
import { bridgeNickname } from './names.mjs'

const timeout = () => AbortSignal.timeout(15_000)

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
