import { chromium, expect } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { rmSync } from 'node:fs'
import net from 'node:net'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'
import { Codec } from '@honeybbq/teamspeak'
import { OpusCodec } from '../src/audio-codec.mjs'

const QZ_URL = 'http://127.0.0.1:19445'
const LIVEKIT_URL = 'ws://127.0.0.1:19880'
const TS3_ADDR = process.env.TS3_ADDR || '127.0.0.1:19987'
const TS3_QUERY_PORT = Number(process.env.TS3_QUERY_PORT || '19011')
const TS3_QUERY_PASSWORD = process.env.TS3_QUERY_PASSWORD || ''
const TS3_CONTAINER = process.env.TS3_CONTAINER || ''
const NAME_A = 'Fault A'
const NAME_B = 'Fault B'
const NAME_C = 'Fault C'
const SAMPLES = 960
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
    await sleep(200)
  }
  throw new Error('timed out waiting for ' + label + (lastError ? ': ' + lastError.message : ''))
}

async function waitForHttp (url, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  let last = ''
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.status === 200) return
      last = 'status ' + response.status
    } catch (error) {
      last = error.message
    }
    await sleep(100)
  }
  throw new Error('server did not become ready at ' + url + ': ' + last)
}

function tcpOpen (port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port })
    socket.setTimeout(1000, () => { socket.destroy(); resolve(false) })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => { socket.destroy(); resolve(false) })
  })
}

async function waitForTcp (port, timeoutMs = 60_000) {
  await until('TCP port ' + port, () => tcpOpen(port), timeoutMs)
}

function tone (frequency, offset) {
  const pcm = new Int16Array(SAMPLES)
  for (let i = 0; i < SAMPLES; i++) pcm[i] = Math.round(9000 * Math.sin(2 * Math.PI * frequency * (offset + i) / 48000))
  return pcm
}

function energy (pcm) {
  let sum = 0
  for (const sample of pcm) sum += sample * sample
  return sum
}

const children = []
const pumps = []
const nativeDecoders = new Map()
const nativeClients = []
const joinTokens = []
let stop = false
let browser, livekit, server, bridge, adminPage, guestPage, ts3C, ts3Identity
let identityFile, channelMapFile, livekitSecret, adminSecret, currentBridgeToken, bridgeToken

function waitExit (child, timeoutMs = 10_000) {
  return new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve({ code: child.exitCode, signal: child.signalCode })
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {}; resolve({ code: null, signal: 'timeout' }) }, timeoutMs)
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }) })
  })
}

function liveKitConfig () {
  return JSON.stringify({
    port: 19880,
    bind_addresses: ['127.0.0.1'],
    rtc: { node_ip: '127.0.0.1', tcp_port: 19881, udp_port: 19882, enable_loopback_candidate: true },
    keys: { testkey: livekitSecret },
    logging: { level: 'error' },
  })
}

async function startLiveKit () {
  const child = spawn(process.env.LIVEKIT_BIN || 'livekit-server', [], {
    env: { ...process.env, LIVEKIT_CONFIG: liveKitConfig() },
    stdio: 'inherit',
  })
  children.push(child)
  await waitForHttp('http://127.0.0.1:19880/')
  return child
}

function startQz (token) {
  const exe = process.env.QUIETZONE_BIN
  if (!exe) throw new Error('QUIETZONE_BIN is required')
  const child = spawn(exe, ['-listen', '127.0.0.1:19445', '-db', ':memory:', '-max-users', '10'], {
    env: {
      ...process.env,
      QUIETZONE_ADMIN: adminSecret,
      QUIETZONE_BRIDGE_TOKEN: token,
      QUIETZONE_LIVEKIT_URL: LIVEKIT_URL,
      LIVEKIT_API_KEY: 'testkey',
      LIVEKIT_API_SECRET: livekitSecret,
    },
    stdio: 'inherit',
  })
  children.push(child)
  return child
}

function startBridge (token) {
  const child = spawn(process.execPath, ['bridge/ts3/src/main.mjs'], {
    env: {
      ...process.env,
      QUIETZONE_URL: QZ_URL,
      QUIETZONE_BRIDGE_TOKEN: token,
      QUIETZONE_BRIDGE_CHANNEL: '1',
      QUIETZONE_BRIDGE_INTERVAL_MS: '1000',
      TS3_ADDR,
      TS3_QUERY_HOST: '127.0.0.1',
      TS3_QUERY_PORT: String(TS3_QUERY_PORT),
      TS3_QUERY_USER: 'serveradmin',
      TS3_QUERY_PASSWORD,
      TS3_CHANNEL_MAP_FILE: channelMapFile,
      TS3_IDENTITY_FILE: identityFile,
      QUIETZONE_LIVEKIT_URL: LIVEKIT_URL,
      LIVEKIT_API_KEY: 'testkey',
      LIVEKIT_API_SECRET: livekitSecret,
    },
    stdio: 'inherit',
  })
  children.push(child)
  return child
}

async function tree () {
  return await (await fetch(QZ_URL + '/api/tree')).json()
}

async function connected (page) {
  return await page.locator('footer').innerText().then(text => text.includes('已连接语音')).catch(() => false)
}

async function join (page, name, password) {
  await page.goto(QZ_URL, { waitUntil: 'domcontentloaded' })
  await page.getByLabel('昵称').waitFor({ timeout: 20_000 })
  await page.getByLabel('昵称').fill(name)
  if (password) await page.locator('input[type=password]').first().fill(password)
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/api/join') && r.request().method() === 'POST', { timeout: 25_000 }),
    page.getByRole('button', { name: '加入', exact: true }).click(),
  ])
  if (response.status() !== 200) throw new Error('join ' + name + ' failed with ' + response.status())
  const { token } = await response.json()
  joinTokens.push(token)
  await page.evaluate(token => {
    clearInterval(window.__faultKeepAlive)
    window.__faultKeepAlive = setInterval(() => fetch('/api/tree', { headers: { Authorization: 'Bearer ' + token } }).catch(() => {}), 5000)
  }, token)
  await page.waitForFunction(() => document.querySelector('footer')?.innerText.includes('已连接语音'), null, { timeout: 30_000 })
}

async function audioState (page, peerId) {
  return await page.evaluate(peerId => {
    const element = document.querySelector('audio[data-qz-voice="true"][data-peer="' + peerId + '"]')
    if (!element) return null
    const track = element.srcObject?.getAudioTracks?.()[0]
    return {
      volume: element.volume,
      paused: element.paused,
      muted: element.muted,
      readyState: element.readyState,
      trackMuted: track?.muted ?? null,
    }
  }, peerId)
}

async function p2pPackets (page) {
  return await page.evaluate(async () => {
    const elements = [...document.querySelectorAll('audio[data-qz-voice="direct"]')]
      .filter(a => !a.paused && !a.muted && a.volume > 0 && a.readyState >= 2)
    if (elements.length !== 1) return -1
    const track = elements[0].srcObject?.getAudioTracks?.()[0]
    const receiver = window.connections.flatMap(c => c.getReceivers()).find(r => r.track === track)
    if (!receiver || track.muted) return -1
    for (const stat of (await receiver.getStats()).values()) {
      if (stat.type === 'inbound-rtp' && stat.kind === 'audio') return stat.packetsReceived
    }
    return -1
  })
}

async function waitForP2P () {
  await until('Web B row in UI', async () => (await adminPage.locator('.tree-member').filter({ hasText: NAME_B }).count()) > 0, 25_000)
  await adminPage.locator('.tree-member').filter({ hasText: NAME_B }).first().click()
  await until('P2P direct route', async () => (await adminPage.locator('.member-details').innerText()).includes('P2P 直连'), 30_000)
  await until('P2P audio packets', async () => (await p2pPackets(adminPage)) > 0 && (await p2pPackets(guestPage)) > 0, 25_000)
}

async function connectTs3 (name, identity, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    let client
    try {
      client = new Client(identity, TS3_ADDR, name)
      await client.connect({ signal: AbortSignal.timeout(8000) })
      await client.view.whenReady({ signal: AbortSignal.timeout(8000) })
      nativeClients.push(client)
      return client
    } catch (error) {
      lastError = error
      try { await client?.disconnect() } catch {}
      await sleep(3000)
    }
  }
  throw new Error('could not connect native TS3 client: ' + (lastError?.message || lastError))
}

function watch (client) {
  const heard = new Map()
  client.on('voiceData', event => {
    if (event.whisper || !event.data?.length) return
    let row = heard.get(event.clientID)
    if (!row) { row = { frames: 0, energy: 0 }; heard.set(event.clientID, row) }
    try {
      const key = client.clientID + ':' + event.clientID
      let decoder = nativeDecoders.get(key)
      if (!decoder) { decoder = new OpusCodec(); nativeDecoders.set(key, decoder) }
      row.frames++
      row.energy += energy(decoder.decodePacket(event.data))
    } catch {}
  })
  return heard
}

function startPump (client, frequency) {
  const pump = (async () => {
    const encoder = new OpusCodec()
    let offset = 0
    try {
      while (!stop && client === ts3C) {
        try {
          client.sendVoice(encoder.encodeFrame(tone(frequency, offset)), Codec.OpusVoice)
        } catch {}
        offset += SAMPLES
        await sleep(20)
      }
    } finally {
      encoder.close()
    }
  })()
  pumps.push(pump)
}

async function p2pGrowthDuringFault (label, before, durationMs = 6000) {
  await sleep(durationMs)
  const after = [await p2pPackets(adminPage), await p2pPackets(guestPage)]
  if (!(after[0] > before[0] + 3 && after[1] > before[1] + 3)) {
    throw new Error(label + ': P2P packets did not keep growing ' + JSON.stringify({ before, after }))
  }
  if (!(await connected(adminPage)) || !(await connected(guestPage))) throw new Error(label + ': a web page left voice')
}

async function expectBidirectional (heard, label, timeoutMs = 50_000) {
  let virtualC
  await until(label + ': members in QuietZone', async () => {
    const snapshot = await tree()
    const a = snapshot.members.find(member => member.name === NAME_A && !member.bridge)
    const b = snapshot.members.find(member => member.name === NAME_B && !member.bridge)
    const c = snapshot.members.find(member => member.name === NAME_C && member.bridge)
    if (!a || !b || !c) return false
    virtualC = c.id
    return true
  }, timeoutMs)
  for (const page of [adminPage, guestPage]) {
    await until(label + ': browser audio element for TS3 C', async () => {
      const state = await audioState(page, virtualC)
      return Boolean(state && !state.paused && !state.muted && state.readyState >= 2 && state.volume > 0)
    }, timeoutMs)
  }
  let webEntries
  await until(label + ': native TS3 view contains one bridged client per web member', async () => {
    const entries = [...ts3C.view.clients.values()]
    const a = entries.filter(entry => entry.nickname === NAME_A)
    const b = entries.filter(entry => entry.nickname === NAME_B)
    if (a.length !== 1 || b.length !== 1) return false
    webEntries = [a[0], b[0]]
    return true
  }, timeoutMs)
  const baseline = webEntries.map(entry => heard.get(entry.id)?.frames || 0)
  await until(label + ': TS3 receives both web audio streams', async () => {
    return webEntries.every((entry, index) => {
      const row = heard.get(entry.id)
      return row && row.frames >= baseline[index] + 8 && row.energy > 100000
    })
  }, timeoutMs)
  for (const page of [adminPage, guestPage]) {
    if (!(await connected(page))) throw new Error(label + ': a web page is not connected')
  }
}

try {
  if (!TS3_QUERY_PASSWORD) throw new Error('TS3_QUERY_PASSWORD is required')
  livekitSecret = randomUUID()
  adminSecret = randomUUID()
  identityFile = joinPath(tmpdir(), 'qz-ts3-faults-' + randomUUID() + '.json')
  channelMapFile = joinPath(tmpdir(), 'qz-ts3-fault-channels-' + randomUUID() + '.json')

  await waitForTcp(TS3_QUERY_PORT, 60_000)
  livekit = await startLiveKit()
  bridgeToken = randomUUID()
  currentBridgeToken = bridgeToken
  server = startQz(currentBridgeToken)
  await waitForHttp(QZ_URL + '/api/tree')
  await sleep(1500)
  bridge = startBridge(currentBridgeToken)

  browser = await chromium.launch({ args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
  ] })
  adminPage = await browser.newPage()
  guestPage = await browser.newPage()
  for (const page of [adminPage, guestPage]) {
    page.setDefaultTimeout(10_000)
    await page.addInitScript(() => {
      localStorage.setItem('quietzone.settings.v1', JSON.stringify({ direct: true, model: 'off' }))
      window.connections = []
      const NativeRTCPeerConnection = window.RTCPeerConnection
      window.RTCPeerConnection = class extends NativeRTCPeerConnection {
        constructor (...args) { super(...args); window.connections.push(this) }
      }
    })
  }
  await join(adminPage, NAME_A, adminSecret)
  await join(guestPage, NAME_B, '')
  await waitForP2P()
  await sleep(3000)

  ts3Identity = generateIdentitySync(8)
  ts3C = await connectTs3(NAME_C, ts3Identity)
  const heardC = watch(ts3C)
  startPump(ts3C, 880)
  await expectBidirectional(heardC, 'baseline')
  console.log('BASELINE PASSED')

  // 1. Normal SIGTERM: graceful bridge shutdown must keep web P2P alive, expire
  // virtual members, then recover on restart.
  console.log('=== FAULT 1: normal SIGTERM bridge ===')
  const beforeSigterm = [await p2pPackets(adminPage), await p2pPackets(guestPage)]
  const sigtermBridge = bridge
  bridge = null
  sigtermBridge.kill('SIGTERM')
  const sigtermExit = await waitExit(sigtermBridge, 10_000)
  if (sigtermExit.code !== 0) throw new Error('bridge did not exit cleanly on SIGTERM: ' + JSON.stringify(sigtermExit))
  console.log('bridge exited cleanly on SIGTERM', JSON.stringify(sigtermExit))
  await p2pGrowthDuringFault('during bridge SIGTERM', beforeSigterm, 5000)
  await until('virtual TS3 member expires after SIGTERM', async () => {
    const snapshot = await tree()
    return !snapshot.members.some(member => member.name === NAME_C && member.bridge)
  }, 30_000)
  await until('native TS3 view drops bridged web identities', async () => {
    const names = [...ts3C.view.clients.values()].map(entry => entry.nickname)
    return !names.includes(NAME_A) && !names.includes(NAME_B)
  }, 20_000)
  // Graceful SIGTERM clears the roster immediately, unlike the lease expiry
  // after a crash. Leave enough time for TS3's connection antiflood to decay
  // before restarting (the crash test waits out its 15s lease first).
  await sleep(12_000)
  bridge = startBridge(currentBridgeToken)
  await expectBidirectional(heardC, 'SIGTERM recovery', 90_000)
  console.log('SIGTERM FAULT PASSED')

  // 2. Restart the TS3 server process. Web P2P must keep flowing while TS3 is
  // down; bridge must reconnect query and voice clients without duplicates.
  console.log('=== FAULT 2: TS3 restart ===')
  if (!TS3_CONTAINER) throw new Error('TS3_CONTAINER is required for the TS3 restart test')
  const beforeTs3Restart = [await p2pPackets(adminPage), await p2pPackets(guestPage)]
  const oldTs3 = ts3C
  ts3C = null
  try { await oldTs3?.disconnect() } catch {}
  execFileSync('docker', ['restart', TS3_CONTAINER], { stdio: 'inherit' })
  await p2pGrowthDuringFault('during TS3 restart', beforeTs3Restart, 5000)
  ts3C = await connectTs3(NAME_C, ts3Identity, 90_000)
  const heardAfterTs3 = watch(ts3C)
  startPump(ts3C, 880)
  await expectBidirectional(heardAfterTs3, 'TS3 restart recovery', 80_000)
  console.log('TS3 RESTART FAULT PASSED')

  // 3. Stop LiveKit server completely, restart it, and require the bridge and
  // browser call to recover without a page reload.
  console.log('=== FAULT 3: LiveKit disconnect ===')
  const beforeLiveKitStop = [await p2pPackets(adminPage), await p2pPackets(guestPage)]
  livekit.kill('SIGTERM')
  await waitExit(livekit, 10_000)
  livekit = null
  await p2pGrowthDuringFault('during LiveKit outage', beforeLiveKitStop, 5000)
  livekit = await startLiveKit()
  await expectBidirectional(heardAfterTs3, 'LiveKit recovery', 80_000)
  console.log('LIVEKIT FAULT PASSED')

  // 4. Rotate the bridge token: stop bridge, restart QuietZone with the new
  // token, start bridge with it, and re-join web users (QuietZone sessions are
  // held in memory, so a QuietZone restart is a maintenance action).
  console.log('=== FAULT 4: bridge token rotation ===')
  const oldToken = bridgeToken
  const oldBridge = bridge
  bridge = null
  oldBridge.kill('SIGTERM')
  await waitExit(oldBridge, 10_000)
  const oldServer = server
  server = null
  oldServer.kill('SIGTERM')
  await waitExit(oldServer, 10_000)
  const newToken = randomUUID()
  bridgeToken = newToken
  currentBridgeToken = newToken
  server = startQz(newToken)
  await waitForHttp(QZ_URL + '/api/tree')
  const rejected = await fetch(QZ_URL + '/api/bridge/members', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + oldToken },
    body: JSON.stringify({ members: [] }),
  })
  if (rejected.status !== 401) throw new Error('old bridge token was not rejected: ' + rejected.status)
  await sleep(8_000)
  bridge = startBridge(newToken)
  joinTokens.length = 0
  await join(adminPage, NAME_A, adminSecret)
  await join(guestPage, NAME_B, '')
  await waitForP2P()
  await expectBidirectional(heardAfterTs3, 'token rotation recovery', 80_000)
  console.log('TOKEN ROTATION FAULT PASSED')

  console.log('TS3 FAULT MATRIX PASSED')
} catch (error) {
  const detail = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 3500)
  console.log('::error title=TS3 fault matrix::' + detail)
  console.error('TS3 FAULT MATRIX FAILED:', error?.stack || error)
  process.exitCode = 1
} finally {
  stop = true
  await Promise.allSettled(pumps)
  for (const decoder of nativeDecoders.values()) { try { decoder.close() } catch {} }
  for (const client of nativeClients) { try { await client?.disconnect() } catch {} }
  if (browser) await browser.close().catch(() => {})
  for (const token of joinTokens) {
    try {
      await fetch(QZ_URL + '/api/leave', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: '{}',
      })
    } catch {}
  }
  for (const child of children.reverse()) { try { child.kill('SIGTERM') } catch {} }
  await sleep(500)
  if (identityFile) rmSync(identityFile, { force: true })
  if (channelMapFile) rmSync(channelMapFile, { force: true })
}
