import test from 'node:test'
import assert from 'node:assert/strict'
import { PresenceBridge } from '../src/bridge.mjs'
import { memberIdForTs3 } from '../src/names.mjs'

class FakeQuietZone {
  constructor (channels, members) { this.channels = channels; this.members = members; this.posted = [] }
  async snapshot () { return { channels: this.channels, members: this.members, self: '' } }
  async replaceBridgeMembers (members) { this.posted.push(members); return { ok: true } }
}

class FakeGateway {
  constructor () { this.connected = new Map(); this.connects = []; this.disconnects = []; this.next = 1001 }
  async connectWeb (memberId, name) {
    const handle = { memberId, name, clientID: this.next++, uid: 'own-uid-' + memberId }
    this.connects.push({ memberId, name })
    this.connected.set(memberId, handle)
    return handle
  }
  async disconnectWeb (handle) {
    this.disconnects.push(handle.memberId)
    this.connected.delete(handle.memberId)
  }
  uidFor (memberId) { return 'own-uid-' + memberId }
}

class FakeChannelSync {
  constructor () {
    this.channelMap = new Map([[1, 1], [2, 2]])
    this.defaultChannelID = 1
    this.moves = []
    this.clientList = []
  }
  async syncChannels (channels) { this.seenChannels = channels; return new Map(this.channelMap) }
  async clients () { return this.clientList }
  async moveClient (clientID, ts3ChannelID) { this.moves.push([clientID, ts3ChannelID]) }
}

test('multi-channel presence moves web TS3 identities and maps TS3 users back by channel', async () => {
  const qz = new FakeQuietZone([
    { id: 1, parent: 0, name: '挂机', locked: false },
    { id: 2, parent: 0, name: 'CSgo', locked: false },
    { id: 9, parent: 0, name: '密码房', locked: true },
  ], [
    { id: 'web-a', name: 'Web A', channel: 1, bridge: false },
    { id: 'web-b', name: 'Web B', channel: 2, bridge: false },
    { id: 'web-c', name: 'Web C', channel: 9, bridge: false },
  ])
  const gateway = new FakeGateway()
  const channelSync = new FakeChannelSync()
  channelSync.clientList = [
    { id: 201, nickname: 'TS3 C', type: 0, channelID: 2, databaseID: 21, uid: 'uid-c' },
    { id: 202, nickname: 'TS3 D', type: 0, channelID: 7, databaseID: 22, uid: 'uid-d' },
    { id: 203, nickname: 'TS3 E', type: 0, channelID: 1, databaseID: 23, uid: 'uid-e' },
    { id: 300, nickname: 'ServerQuery', type: 1, channelID: 0, databaseID: 30, uid: '' },
  ]
  const bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, channelSync, connectDelayMs: 0 })
  let result = await bridge.tick()
  assert.deepEqual(gateway.connects.map(item => item.memberId), ['web-a', 'web-b'])
  assert.equal(bridge.clients.get('web-a').channel, 1)
  assert.equal(bridge.clients.get('web-b').channel, 2)
  assert.deepEqual(channelSync.moves, [[1002, 2]], 'only the member outside the TS3 default channel is moved')
  assert.deepEqual([...bridge.channelMap], [[1, 1], [2, 2]])
  assert.deepEqual(bridge.activeChannels, [1, 2])
  assert.deepEqual(result, { webMembers: 2, ts3Members: 2 })
  const posted = qz.posted.at(-1)
  assert.deepEqual(posted.map(item => [item.name, item.channel]).sort(), [['TS3 C', 2], ['TS3 E', 1]])
  assert.deepEqual(posted.map(item => item.id).sort(), [memberIdForTs3('uid-c'), memberIdForTs3('uid-e')].sort())
  assert.deepEqual([...bridge.nativeByClientID].sort((a, b) => a[0] - b[0]), [[201, memberIdForTs3('uid-c')], [203, memberIdForTs3('uid-e')]])

  // Moving Web A to channel 2 moves its TS3 identity, without reconnecting.
  qz.members = qz.members.map(item => item.id === 'web-a' ? { ...item, channel: 2 } : item)
  await bridge.tick()
  assert.equal(gateway.connects.length, 2)
  assert.deepEqual(channelSync.moves.at(-1), [1001, 2])
  assert.equal(bridge.clients.get('web-a').channel, 2)

  // Locking channel 2 removes both web identities from TS3 and hides its TS3 users.
  qz.channels = qz.channels.map(item => item.id === 2 ? { ...item, locked: true } : item)
  channelSync.channelMap = new Map([[1, 1]])
  await bridge.tick()
  assert.deepEqual(gateway.disconnects.sort(), ['web-a', 'web-b'])
  assert.deepEqual(bridge.activeChannels, [1])
  assert.deepEqual(qz.posted.at(-1).map(item => item.name), ['TS3 E'])
})
test('bridge waits for a crashed-process TS3 ghost identity to expire before reconnecting', async () => {
  const qz = new FakeQuietZone([{ id: 1, parent: 0, name: '挂机', locked: false }], [
    { id: 'web-a', name: 'Web A', channel: 1, bridge: false },
  ])
  const gateway = new FakeGateway()
  const channelSync = new FakeChannelSync()
  channelSync.clientList = [
    { id: 900, nickname: 'Web A', type: 0, channelID: 1, databaseID: 15, uid: 'own-uid-web-a' },
    { id: 201, nickname: 'TS3 C', type: 0, channelID: 1, databaseID: 21, uid: 'uid-c' },
  ]
  const bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, channelSync, connectDelayMs: 0 })
  let result = await bridge.tick()
  assert.equal(gateway.connects.length, 0, 'do not attempt a clone connection while its UID is still online')
  assert.deepEqual(result, { webMembers: 0, ts3Members: 1 })
  assert.deepEqual(qz.posted.at(-1).map(item => item.name), ['TS3 C'], 'the ghost own identity is not published as a virtual member')
  assert.deepEqual([...bridge.nativeByClientID.values()], [memberIdForTs3('uid-c')])

  channelSync.clientList = [{ id: 201, nickname: 'TS3 C', type: 0, channelID: 1, databaseID: 21, uid: 'uid-c' }]
  await bridge.tick() // refresh the client cache; ghost still in the old snapshot
  assert.equal(gateway.connects.length, 0)
  result = await bridge.tick()
  assert.equal(gateway.connects.length, 1)
  assert.deepEqual(result, { webMembers: 1, ts3Members: 1 })
})