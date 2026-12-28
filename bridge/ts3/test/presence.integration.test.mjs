import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'
import { IdentityStore } from '../src/identity-store.mjs'
import { QuietZoneApi } from '../src/quietzone.mjs'
import { TeamspeakGateway } from '../src/ts3-gateway.mjs'
import { PresenceBridge } from '../src/bridge.mjs'

const TS3_ADDR = process.env.TS3_ADDR
const QZ_URL = process.env.QZ_URL
const BRIDGE_TOKEN = process.env.QZ_BRIDGE_TOKEN
const enabled = Boolean(TS3_ADDR && QZ_URL && BRIDGE_TOKEN)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function until (label, check, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(200)
  }
  throw new Error('timed out waiting for ' + label + (lastError ? ': ' + lastError.message : ''))
}

test('2 web + 2 TS3 members reconcile across QuietZone and TeamSpeak 3', { skip: enabled ? false : 'TS3_ADDR, QZ_URL and QZ_BRIDGE_TOKEN are required' }, async () => {
  const qz = new QuietZoneApi({ baseUrl: QZ_URL, token: BRIDGE_TOKEN })
  const directory = mkdtempSync(join(tmpdir(), 'qz-ts3-presence-'))
  const tokens = []
  const natives = []
  const keepAlive = setInterval(() => {
    for (const token of tokens) {
      fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + token } }).catch(() => {})
    }
  }, 1500)
  let bridge

  async function joinQuietZone (name) {
    const response = await fetch(QZ_URL + '/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    if (response.status !== 200) throw new Error('join failed: ' + await response.text())
    const { token } = await response.json()
    tokens.push(token)
    return token
  }

  async function connectNative (name) {
    const client = new Client(generateIdentitySync(8), TS3_ADDR, name)
    await client.connect({ signal: AbortSignal.timeout(15_000) })
    await client.view.whenReady({ signal: AbortSignal.timeout(15_000) })
    natives.push(client)
    return client
  }

  async function namesInQuietZone () {
    return (await qz.snapshot()).members.map(member => member.name).sort()
  }

  function namesInTs3View (client) {
    return [...client.view.clients.values()].map(entry => entry.nickname).sort()
  }

  try {
    const tokenA = await joinQuietZone('Web A')
    const tokenB = await joinQuietZone('Web B')
    assert.ok(tokenA && tokenB)
    const identityStore = new IdentityStore(join(directory, 'identities.json'))
    const gateway = new TeamspeakGateway({ address: TS3_ADDR, identityStore })
    bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, connectDelayMs: 800, sleep })

    await until('bridge connects one TS3 identity per web member', async () => {
      const result = await bridge.tick()
      return result.webMembers === 2
    })
    assert.deepEqual(await namesInQuietZone(), ['Web A', 'Web B'])

    const ts3C = await connectNative('TS3 C')
    await sleep(800)
    const ts3D = await connectNative('TS3 D')

    const bothNativeVisible = await until('four distinct members in QuietZone', async () => {
      const result = await bridge.tick()
      const snapshot = await qz.snapshot()
      return result.ts3Members === 2 && snapshot.members.length === 4 ? snapshot : false
    })
    assert.deepEqual(bothNativeVisible.members.map(member => member.name).sort(), ['TS3 C', 'TS3 D', 'Web A', 'Web B'])
    assert.equal(new Set(bothNativeVisible.members.map(member => member.id)).size, 4)
    const virtual = bothNativeVisible.members.filter(member => member.bridge)
    assert.equal(virtual.length, 2)
    assert.ok(virtual.every(member => member.channel === 1 && /^ts3[a-f0-9]{32}$/.test(member.id)))
    await until('both directions show the same four members', async () => {
      return JSON.stringify(namesInTs3View(ts3D)) === JSON.stringify(['TS3 C', 'TS3 D', 'Web A', 'Web B'])
    })

    await ts3C.disconnect()
    await until('TS3 C disappears from QuietZone', async () => {
      await bridge.tick()
      return JSON.stringify(await namesInQuietZone()) === JSON.stringify(['TS3 D', 'Web A', 'Web B'])
    })
    await until('TS3 D sees TS3 C leave', async () => {
      return JSON.stringify(namesInTs3View(ts3D)) === JSON.stringify(['TS3 D', 'Web A', 'Web B'])
    })

    const leave = await fetch(QZ_URL + '/api/leave', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + tokenB, 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(leave.status, 204)
    await until('web B disappears from both sides', async () => {
      await bridge.tick()
      const inQz = JSON.stringify(await namesInQuietZone()) === JSON.stringify(['TS3 D', 'Web A'])
      const inTs3 = JSON.stringify(namesInTs3View(ts3D)) === JSON.stringify(['TS3 D', 'Web A'])
      return inQz && inTs3
    })

    await bridge.stop()
    bridge = undefined
    const afterStop = await qz.snapshot()
    assert.deepEqual(afterStop.members.map(member => member.name).sort(), ['Web A'])
    assert.equal(afterStop.members.filter(member => member.bridge).length, 0)
    await until('native TS3 view drops the bridge identities after stop', async () => {
      return JSON.stringify(namesInTs3View(ts3D)) === JSON.stringify(['TS3 D'])
    })
  } catch (error) {
    const detail = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 3500)
    console.log('::error title=TS3 presence integration::' + detail)
    throw error
  } finally {
    clearInterval(keepAlive)
    if (bridge) await bridge.stop().catch(() => {})
    for (const client of natives) await client.disconnect().catch(() => {})
    for (const token of tokens) {
      await fetch(QZ_URL + '/api/leave', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {})
    }
    rmSync(directory, { recursive: true, force: true })
  }
})