import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'
import { ClientType } from '@honeybbq/teamspeak'
import { TeamspeakQuery } from '../src/ts3-query.mjs'

const QZ_URL = process.env.QZ_URL
const BRIDGE_TOKEN = process.env.QZ_BRIDGE_TOKEN
const QZ_ADMIN = process.env.QZ_ADMIN
const TS3_ADDR = process.env.TS3_ADDR
const TS3_QUERY_HOST = process.env.TS3_QUERY_HOST
const TS3_QUERY_PORT = process.env.TS3_QUERY_PORT
const TS3_QUERY_USER = process.env.TS3_QUERY_USER
const TS3_QUERY_PASSWORD = process.env.TS3_QUERY_PASSWORD
const enabled = Boolean(QZ_URL && BRIDGE_TOKEN && QZ_ADMIN && TS3_ADDR && TS3_QUERY_HOST && TS3_QUERY_PORT && TS3_QUERY_USER && TS3_QUERY_PASSWORD)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function until (label, check, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      if (await check()) return
    } catch (error) {
      lastError = error
    }
    await sleep(500)
  }
  throw new Error('timed out waiting for ' + label + (lastError ? ': ' + lastError.message : ''))
}

async function request (path, token, body) {
  const response = await fetch(QZ_URL + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(path + ' -> ' + response.status + ' ' + await response.text())
  return response.status === 204 ? undefined : await response.json()
}

test('channel tree and member channels mirror between QuietZone and TS3', { skip: enabled ? false : 'channel integration environment is required' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qz-ts3-channels-'))
  const query = new TeamspeakQuery({ host: TS3_QUERY_HOST, port: TS3_QUERY_PORT, username: TS3_QUERY_USER, password: TS3_QUERY_PASSWORD })
  const children = []
  const tokens = []
  let native, heartbeat
  let bridgeLog = ''
  async function state () { return await fetch(QZ_URL + '/api/tree').then(response => response.json()) }
  async function channels () { return await query.channels() }
  async function voiceClients () { return (await query.clients()).filter(client => client.type === ClientType.Voice) }
  async function snapshotMember (name) { return (await state()).members.find(member => member.name === name) }

  try {
    await query.connect()
    const admin = await request('/api/join', null, { name: 'Owner', password: QZ_ADMIN })
    const ownerToken = admin.token
    tokens.push(ownerToken)
    const owner = (await request('/api/tree', ownerToken)).self
    heartbeat = setInterval(() => {
      for (const token of tokens) request('/api/tree', token).catch(() => {})
    }, 4000)

    const bridge = spawn(process.execPath, ['bridge/ts3/src/main.mjs'], {
      env: {
        ...process.env,
        QUIETZONE_URL: QZ_URL,
        QUIETZONE_BRIDGE_TOKEN: BRIDGE_TOKEN,
        QUIETZONE_BRIDGE_CHANNEL: '1',
        QUIETZONE_BRIDGE_INTERVAL_MS: '1000',
        TS3_ADDR,
        TS3_QUERY_HOST,
        TS3_QUERY_PORT,
        TS3_QUERY_USER,
        TS3_QUERY_PASSWORD,
        TS3_IDENTITY_FILE: join(dir, 'identities.json'),
        TS3_CHANNEL_MAP_FILE: join(dir, 'channels.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.push(bridge)
    bridge.stdout.on('data', chunk => { bridgeLog += chunk.toString() })
    bridge.stderr.on('data', chunk => { bridgeLog += chunk.toString() })

    async function mirrorMatches () {
      const qz = await state()
      const ts3 = await channels()
      return qz.channels.every(qzChannel => {
        if (qzChannel.locked) return !ts3.some(channel => channel.name === qzChannel.name)
        const channel = ts3.find(item => item.name === qzChannel.name)
        if (!channel) return false
        if (!qzChannel.parent) return channel.parentID === 0
        const qzParent = qz.channels.find(item => item.id === qzChannel.parent)
        const ts3Parent = ts3.find(item => item.name === qzParent?.name)
        return ts3Parent && channel.parentID === ts3Parent.id
      })
    }

    await until('TS3 mirrors the QuietZone channel tree', mirrorMatches)
    let qz = await state()
    let ts3 = await channels()
    assert.equal(ts3.length, qz.channels.length)
    assert.equal(ts3.find(channel => channel.isDefault).name, qz.channels.find(channel => channel.id === 1).name)

    await request('/api/channel', ownerToken, { action: 'create', channel: 0, name: '测试频道' })
    qz = await state()
    const testChannel = qz.channels.find(channel => channel.name === '测试频道')
    assert.ok(testChannel)
    await until('created channel appears in TS3', async () => (await channels()).some(channel => channel.name === '测试频道'))
    await request('/api/channel', ownerToken, { action: 'inside', channel: testChannel.id, anchor: 2 })
    await until('moved channel gets the mapped TS3 parent', async () => {
      const list = await channels()
      const child = list.find(channel => channel.name === '测试频道')
      const parent = list.find(channel => channel.name === '交流区')
      return child?.parentID === parent?.id
    })
    await request('/api/channel', ownerToken, { action: 'rename', channel: 2, name: '交流区-新' })
    await until('renamed QuietZone channel is renamed in TS3', async () => (await channels()).some(channel => channel.name === '交流区-新'))
    const targetTs3 = (await channels()).find(channel => channel.name === '交流区-新')

    const guest = await request('/api/join', null, { name: 'Web Two' })
    const guestToken = guest.token
    tokens.push(guestToken)
    await until('bridge creates TS3 identities for both web members', async () => {
      const clients = await voiceClients()
      return clients.some(client => client.nickname === 'Owner') && clients.some(client => client.nickname === 'Web Two')
    })
    await request('/api/switch', guestToken, { channel: 2 })
    await until('switching QuietZone channel moves the web TS3 identity', async () => {
      const client = (await voiceClients()).find(item => item.nickname === 'Web Two')
      return client?.channelID === targetTs3.id
    })
    assert.equal((await snapshotMember('Web Two')).channel, 2)

    native = new Client(generateIdentitySync(8), TS3_ADDR, 'TS3 C')
    await native.connect({ signal: AbortSignal.timeout(15_000) })
    await native.view.whenReady({ signal: AbortSignal.timeout(15_000) })
    await until('a TS3 native user is mapped as a virtual member in the matching QuietZone channel', async () => {
      const member = await snapshotMember('TS3 C')
      return member?.bridge === true && member.channel === 1
    })
    assert.ok(owner)
    assert.equal((await voiceClients()).find(item => item.nickname === 'Owner')?.channelID, (await channels()).find(channel => channel.isDefault).id)

    await query.moveClient(native.clientID, targetTs3.id)
    await until('moving the TS3 user updates its QuietZone channel', async () => (await snapshotMember('TS3 C'))?.channel === 2)

    const ts3Only = await query.createChannel({ name: 'TS3 Only', order: 0, isPermanent: true })
    await query.moveClient(native.clientID, ts3Only)
    await until('a TS3-only channel member is not mirrored into QuietZone', async () => !(await snapshotMember('TS3 C')), 8000)
    await query.moveClient(native.clientID, targetTs3.id)
    await until('native user reappears after returning to a mapped channel', async () => (await snapshotMember('TS3 C'))?.channel === 2)
    await query.deleteChannel(ts3Only)

    await request('/api/channel', ownerToken, { action: 'create', channel: 0, name: 'Secret Room' })
    qz = await state()
    const secret = qz.channels.find(channel => channel.name === 'Secret Room')
    assert.ok(secret)
    await until('new secret-room candidate is mirrored before locking', async () => (await channels()).some(channel => channel.name === 'Secret Room'))
    await request('/api/channel-password', ownerToken, { channel: secret.id, action: 'set', password: 'secret-pass-123' })
    await until('locking a QuietZone channel removes its TS3 mirror', async () => !(await channels()).some(channel => channel.name === 'Secret Room'))
    assert.equal((await state()).channels.find(channel => channel.id === secret.id)?.locked, true)
    await request('/api/channel-password', ownerToken, { channel: secret.id, action: 'clear' })
    await until('clearing the password restores a mapped TS3 channel', async () => (await channels()).some(channel => channel.name === 'Secret Room'))

    await request('/api/channel', ownerToken, { action: 'delete', channel: testChannel.id })
    await until('deleting a QuietZone channel deletes its TS3 mirror', async () => !(await channels()).some(channel => channel.name === '测试频道'))
    assert.equal((await channels()).some(channel => channel.name === 'TS3 Only'), false)
    console.log('channel tree and member sync passed', JSON.stringify({ channelCount: (await channels()).length }))
  } catch (error) {
    const detail = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 3000)
    console.log('::error title=TS3 channel integration::' + detail)
    if (bridgeLog) console.log('--- bridge log tail ---', bridgeLog.slice(-2500).replace(/\n/g, ' | '))
    throw error
  } finally {
    clearInterval(heartbeat)
    try { await native?.disconnect() } catch {}
    for (const child of children) { try { child.kill('SIGTERM') } catch {} }
    await sleep(300)
    await query.close().catch(() => {})
    for (const token of tokens) await fetch(QZ_URL + '/api/leave', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {})
    rmSync(dir, { recursive: true, force: true })
  }
})
