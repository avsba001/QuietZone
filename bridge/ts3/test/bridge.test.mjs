import test from 'node:test'
import assert from 'node:assert/strict'
import { PresenceBridge, virtualMembers } from '../src/bridge.mjs'
import { memberIdForTs3 } from '../src/names.mjs'

class FakeQuietZone {
  constructor (members) {
    this.members = members
    this.posted = []
  }

  async snapshot () {
    return { members: this.members, channels: [{ id: 1 }], self: '' }
  }

  async replaceBridgeMembers (members) {
    this.posted.push(members)
    return { ok: true }
  }
}

class FakeGateway {
  constructor (native) {
    this.native = native
    this.connected = new Map()
    this.connects = []
    this.disconnects = []
    this.rosterCalls = 0
  }

  async connectWeb (memberId, name) {
    this.connects.push({ memberId, name })
    const handle = { memberId, name }
    this.connected.set(memberId, handle)
    return handle
  }

  async disconnectWeb (handle) {
    this.disconnects.push(handle.memberId)
    this.connected.delete(handle.memberId)
  }

  async roster (handles) {
    this.rosterCalls++
    if (handles.length === 0) return []
    return this.native
  }
}

test('presence bridge connects one TS3 identity per web member and publishes native TS3 members once', async () => {
  const qz = new FakeQuietZone([
    { id: 'web-a', name: 'Web A', channel: 1, bridge: false },
    { id: 'web-b', name: 'Web B', channel: 1, bridge: false },
    { id: 'web-other', name: 'Not bridged', channel: 2, bridge: false },
    { id: 'ts3stale000000000000000000000000', name: 'TS3 stale', channel: 1, bridge: true },
  ])
  const gateway = new FakeGateway([
    { clientID: 8, uid: 'uid-c', name: 'TS3 C' },
    { clientID: 9, uid: 'uid-d', name: 'TS3 D' },
  ])
  const bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, connectDelayMs: 0 })

  await bridge.tick()
  assert.deepEqual(gateway.connects.map(x => x.memberId), ['web-a', 'web-b'])
  assert.equal(gateway.connected.size, 2)
  assert.deepEqual(qz.posted.at(-1), [
    { id: memberIdForTs3('uid-c'), name: 'TS3 C', channel: 1 },
    { id: memberIdForTs3('uid-d'), name: 'TS3 D', channel: 1 },
  ])
  assert.equal(qz.posted.at(-1).some(m => m.name === 'TS3 stale'), false, 'stale virtual member is replaced, never echoed back')

  await bridge.tick()
  assert.equal(gateway.connects.length, 2, 'existing web members must not get new TS3 identities every tick')

  qz.members = qz.members.filter(m => m.id !== 'web-b')
  gateway.native = gateway.native.filter(m => m.uid !== 'uid-c')
  await bridge.tick()
  assert.deepEqual(gateway.disconnects, ['web-b'])
  assert.deepEqual(gateway.connected.keys().toArray(), ['web-a'])
  assert.deepEqual(qz.posted.at(-1).map(m => m.name), ['TS3 D'])
  assert.deepEqual([...bridge.nativeByClientID], [[9, memberIdForTs3('uid-d')]])

  await bridge.stop()
  assert.equal(gateway.connected.size, 0)
  assert.deepEqual(qz.posted.at(-1), [])
})

test('virtualMembers filters by configured channel and maps client IDs out of the result', () => {
  assert.deepEqual(virtualMembers([
    { id: 3, clientID: 3, name: 'Bridged' },
    { id: 9, clientID: 9, name: 'Native', channelID: 1n },
  ], new Set([3]), 1), [{ id: memberIdForTs3('9'), name: 'Native', channel: 1 }])
})

test('presence bridge backs off exponentially after TS3 connect is flood-banned', async () => {
  const qz = new FakeQuietZone([{ id: 'web-a', name: 'Web A', channel: 1, bridge: false }])
  const gateway = new FakeGateway([])
  let attempts = 0
  let fail = true
  gateway.connectWeb = async (memberId, name) => {
    attempts++
    if (fail) throw new Error('connection failed: banned (flood prevention) (3329)')
    const handle = { memberId, name }
    gateway.connected.set(memberId, handle)
    return handle
  }
  let clock = 1000
  const bridge = new PresenceBridge({
    quietzone: qz, gateway, channelId: 1, connectDelayMs: 0, now: () => clock,
    connectRetryMs: 8000, maxConnectRetryMs: 60000, sleep: async () => {},
  })

  await assert.rejects(bridge.tick(), /3329/)
  assert.equal(attempts, 1)
  clock = 1500
  await bridge.tick()
  assert.equal(attempts, 1, 'no new connect inside the cooldown window')
  clock = 9000
  await assert.rejects(bridge.tick(), /3329/)
  assert.equal(attempts, 2, 'retry once the first cooldown has elapsed')
  clock = 20000
  await bridge.tick()
  assert.equal(attempts, 2, 'second failure doubles the cooldown')
  clock = 25000
  fail = false
  await bridge.tick()
  assert.equal(attempts, 3)
  assert.equal(bridge.clients.size, 1)
  assert.equal(bridge.connectRetryCount, 0)
})
