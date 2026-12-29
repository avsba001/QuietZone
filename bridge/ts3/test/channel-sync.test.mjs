import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChannelSync } from '../src/channel-sync.mjs'

const qz = (id, parent, name, locked = false) => ({ id, parent, name, locked })

class FakeQuery {
  constructor (channels = []) {
    this.list = channels.map(channel => ({ order: 0, isDefault: false, hasPassword: false, ...channel }))
    this.next = Math.max(0, ...this.list.map(channel => channel.id)) + 1
    this.ops = []
  }

  async connect () { this.connected = true }

  async channels () { return this.list.map(channel => ({ ...channel })) }

  channel (id) { return this.list.find(channel => channel.id === id) }

  async createChannel (options) {
    const id = this.next++
    const channel = { id, parentID: Number(options.parentID) || 0, name: options.name, order: Number(options.order) || 0, isDefault: false, hasPassword: false }
    this.list.push(channel)
    this.ops.push(['create', id, options.name, channel.parentID, channel.order])
    return id
  }

  async editChannel (id, settings) {
    const channel = this.channel(id)
    if (settings.name !== undefined) channel.name = settings.name
    if (settings.order !== undefined) channel.order = Number(settings.order)
    this.ops.push(['edit', id, { ...settings }])
  }

  async moveChannel (id, parentID, options = {}) {
    const channel = this.channel(id)
    channel.parentID = Number(parentID) || 0
    if (options.order !== undefined) channel.order = Number(options.order)
    this.ops.push(['move', id, channel.parentID, channel.order])
  }

  async deleteChannel (id, options = {}) {
    this.list = this.list.filter(channel => channel.id !== id)
    this.ops.push(['delete', id, Boolean(options.force)])
  }

  async clients () { return [] }
}

test('channel sync mirrors public QuietZone tree onto the existing TS3 default channel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qz-channel-sync-'))
  try {
    const mapFile = join(dir, 'channels.json')
    const query = new FakeQuery([{ id: 1, parentID: 0, name: 'Default Channel', isDefault: true }])
    const sync = new ChannelSync({ query, mapFile })
    const channels = [
      qz(1, 0, '挂机'), qz(2, 0, 'CSgoooooooo'), qz(3, 2, '子频道'),
      qz(4, 0, '密码房', true),
    ]
    const map = await sync.syncChannels(channels)
    assert.deepEqual([...map], [[1, 1], [2, 2], [3, 3]])
    assert.equal(query.channel(1).name, '挂机')
    assert.equal(query.channel(2).name, 'CSgoooooooo')
    assert.equal(query.channel(2).parentID, 0)
    assert.equal(query.channel(3).name, '子频道')
    assert.equal(query.channel(3).parentID, 2)
    assert.equal(query.list.length, 3)
    assert.equal(query.list.some(channel => channel.name === '密码房'), false)
    assert.equal(query.ops.some(op => op[0] === 'delete'), false)

    const before = query.ops.length
    await sync.syncChannels(channels)
    assert.equal(query.ops.length, before, 'unchanged tree must not issue commands')

    // A fresh process loads the persisted mapping and continues without recreating channels.
    const reloaded = new ChannelSync({ query, mapFile })
    const again = await reloaded.syncChannels(channels)
    assert.deepEqual([...again], [[1, 1], [2, 2], [3, 3]])
    assert.equal(query.ops.length, before)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('channel sync renames, moves, reorders, deletes and locks mapped channels conservatively', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qz-channel-sync-'))
  try {
    const mapFile = join(dir, 'channels.json')
    const query = new FakeQuery([{ id: 1, parentID: 0, name: 'Default Channel', isDefault: true }, { id: 9, parentID: 0, name: 'TS3-only', order: 1 }])
    const sync = new ChannelSync({ query, mapFile })
    const initial = [qz(1, 0, '挂机'), qz(2, 0, 'CSgo'), qz(3, 2, '子频道')]
    await sync.syncChannels(initial)

    const changed = [qz(1, 0, '挂机'), qz(2, 0, 'CSgo2'), qz(3, 0, '子频道')]
    let map = await sync.syncChannels(changed)
    assert.deepEqual([...map], [[1, 1], [2, 10], [3, 11]])
    assert.equal(query.channel(10).name, 'CSgo2')
    assert.equal(query.channel(11).parentID, 0)
    assert.equal(query.channel(11).order, 10)
    assert.ok(query.ops.some(op => op[0] === 'move' && op[1] === 11 && op[2] === 0))

    // Locking a channel unmaps and force-deletes its mirrored TS3 channel.
    const locked = [qz(1, 0, '挂机'), qz(2, 0, 'CSgo2', true), qz(3, 0, '子频道')]
    map = await sync.syncChannels(locked)
    assert.deepEqual([...map], [[1, 1], [3, 11]])
    assert.equal(query.channel(10), undefined)
    assert.ok(query.ops.some(op => op[0] === 'delete' && op[1] === 10 && op[2] === true))
    assert.equal(query.channel(9).name, 'TS3-only', 'TS3-only channels are never touched')

    // Deleting a QuietZone channel removes only its mirrored TS3 channel.
    const deleted = [qz(1, 0, '挂机'), qz(3, 0, '子频道')]
    map = await sync.syncChannels(deleted)
    assert.deepEqual([...map], [[1, 1], [3, 11]])
    assert.ok(query.channel(9))

    // A locked default QuietZone channel unmaps the TS3 default without deleting it.
    const defaultLocked = [qz(1, 0, '挂机', true), qz(3, 0, '子频道')]
    map = await sync.syncChannels(defaultLocked)
    assert.deepEqual([...map], [[3, 11]])
    assert.ok(query.channel(1), 'TS3 default channel cannot be deleted')
    assert.equal(query.channel(1).isDefault, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})