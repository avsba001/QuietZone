import { chromium, expect } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import { rmSync } from 'node:fs'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'
import { Codec } from '@honeybbq/teamspeak'
import { OpusCodec } from '../src/audio-codec.mjs'

const QUIETZONE_URL = 'http://127.0.0.1:19445'
const LIVEKIT_URL = 'ws://127.0.0.1:19880'
const TS3_ADDR = process.env.TS3_ADDR || '127.0.0.1:9987'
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

async function waitForHttp (url, timeoutMs = 20_000) {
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
let browser, ts3C, ts3D, bridge, identityFile, channelMapFile, stop = false
function waitExit (child, timeoutMs = 5000) {
  return new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve()
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {}; resolve() }, timeoutMs)
    child.once('exit', () => { clearTimeout(timer); resolve() })
  })
}

try {
  const livekitSecret = randomUUID()
  const adminSecret = randomUUID()
  const bridgeToken = randomUUID()

  const livekit = spawn(process.env.LIVEKIT_BIN || 'livekit-server', [], {
    env: { ...process.env, LIVEKIT_CONFIG: JSON.stringify({
      port: 19880, bind_addresses: ['127.0.0.1'],
      rtc: { node_ip: '127.0.0.1', tcp_port: 19881, udp_port: 19882, enable_loopback_candidate: true },
      keys: { testkey: livekitSecret }, logging: { level: 'error' },
    }) },
    stdio: 'inherit',
  })
  children.push(livekit)
  await waitForHttp('http://127.0.0.1:19880/')

  const exe = process.env.QUIETZONE_BIN || joinPath(tmpdir(), 'quietzone-ui-' + randomUUID() + (process.platform === 'win32' ? '.exe' : ''))
  if (!process.env.QUIETZONE_BIN) execFileSync('go', ['build', '-o', exe, './cmd/quietzone'], { stdio: 'inherit' })
  const server = spawn(exe, ['-listen', '127.0.0.1:19445', '-db', ':memory:', '-max-users', '10'], {
    env: { ...process.env, QUIETZONE_ADMIN: adminSecret, QUIETZONE_BRIDGE_TOKEN: bridgeToken,
      QUIETZONE_LIVEKIT_URL: LIVEKIT_URL, LIVEKIT_API_KEY: 'testkey', LIVEKIT_API_SECRET: livekitSecret },
    stdio: 'inherit',
  })
  children.push(server)
  await waitForHttp(QUIETZONE_URL + '/api/tree')

  identityFile = joinPath(tmpdir(), 'qz-ts3-ui-' + randomUUID() + '.json')
  channelMapFile = joinPath(tmpdir(), 'qz-ts3-ui-channels-' + randomUUID() + '.json')
  const bridgeEnv = { ...process.env, QUIETZONE_URL, QUIETZONE_BRIDGE_TOKEN: bridgeToken, QUIETZONE_BRIDGE_CHANNEL: '1',
    TS3_CHANNEL_MAP_FILE: channelMapFile,
    QUIETZONE_BRIDGE_INTERVAL_MS: '1000', TS3_ADDR, TS3_IDENTITY_FILE: identityFile,
    QUIETZONE_LIVEKIT_URL: LIVEKIT_URL, LIVEKIT_API_KEY: 'testkey', LIVEKIT_API_SECRET: livekitSecret }
  function startBridge () {
    const child = spawn(process.execPath, ['bridge/ts3/src/main.mjs'], { env: bridgeEnv, stdio: 'inherit' })
    children.push(child)
    return child
  }
  bridge = startBridge()

  browser = await chromium.launch({ args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
  ] })
  const adminPage = await browser.newPage()
  const guestPage = await browser.newPage()
  for (const [page, name] of [[adminPage, 'Web A'], [guestPage, 'Web B']]) {
    page.setDefaultTimeout(8000)
    await page.addInitScript(() => {
      localStorage.setItem('quietzone.settings.v1', JSON.stringify({ direct: true, model: 'off' }))
      window.connections = []
      const NativeRTCPeerConnection = window.RTCPeerConnection
      window.RTCPeerConnection = class extends NativeRTCPeerConnection {
        constructor (...args) { super(...args); window.connections.push(this) }
      }
    })
    await page.goto(QUIETZONE_URL)
    await page.getByLabel('昵称').fill(name)
    if (page === adminPage) await page.locator('input[type=password]').fill(adminSecret)
    const [joinResponse] = await Promise.all([
      page.waitForResponse(response => response.url().includes('/api/join') && response.request().method() === 'POST'),
      page.getByRole('button', { name: '加入', exact: true }).click(),
    ])
    if (joinResponse.status() !== 200) throw new Error('join ' + name + ' failed with ' + joinResponse.status())
    const { token } = await joinResponse.json()
    await page.evaluate(token => {
      window.__keepAlive = setInterval(() => fetch('/api/tree', { headers: { Authorization: 'Bearer ' + token } }).catch(() => {}), 5000)
    }, token)
    await expect(page.locator('footer')).toContainText('已连接语音', { timeout: 15000 })
  }

  await adminPage.locator('.tree-member').filter({ hasText: 'Web B' }).first().click()
  await expect.poll(async () => await adminPage.locator('.member-details').innerText(), { timeout: 15000 }).toContain('P2P 直连')
  for (const [page, label] of [[adminPage, 'Web A'], [guestPage, 'Web B']]) {
    await until('P2P audio packets on ' + label, async () => (await p2pPackets(page)) > 0, 20000)
  }

  await sleep(4000)
  async function connectNative (name) {
    const client = new Client(generateIdentitySync(8), TS3_ADDR, name)
    await client.connect({ signal: AbortSignal.timeout(15_000) })
    await client.view.whenReady({ signal: AbortSignal.timeout(15_000) })
    return client
  }
  ts3C = await connectNative('TS3 C')
  await sleep(900)
  ts3D = await connectNative('TS3 D')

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
  const heardC = watch(ts3C)
  const heardD = watch(ts3D)

  await until('native TS3 view contains both bridged web identities', async () => {
    const names = [...ts3C.view.clients.values()].map(entry => entry.nickname)
    return names.includes('Web A') && names.includes('Web B')
  })

  let snapshot
  await until('QuietZone shows the four members', async () => {
    snapshot = await (await fetch(QUIETZONE_URL + '/api/tree')).json()
    return snapshot.members.length === 4
  })
  const member = name => snapshot.members.find(item => item.name === name)
  const webA = member('Web A')
  const webB = member('Web B')
  const virtualC = member('TS3 C')
  const virtualD = member('TS3 D')
  if (!webA || !webB || !virtualC?.bridge || !virtualD?.bridge) throw new Error('unexpected four-member snapshot')

  for (const page of [adminPage, guestPage]) {
    for (const name of ['TS3 C', 'TS3 D']) {
      await expect(page.locator('.tree-member').filter({ hasText: name }).first()).toBeVisible()
    }
  }

  for (const [client, frequency] of [[ts3C, 880], [ts3D, 1100]]) {
    pumps.push((async () => {
      const encoder = new OpusCodec()
      let offset = 0
      while (!stop) {
        client.sendVoice(encoder.encodeFrame(tone(frequency, offset)), Codec.OpusVoice)
        offset += SAMPLES
        await sleep(20)
      }
    })())
  }

  async function audioState (page, peerId) {
    return await page.evaluate(peerId => {
      const element = document.querySelector('audio[data-qz-voice="true"][data-peer="' + peerId + '"]')
      if (!element) return null
      const track = element.srcObject?.getAudioTracks?.()[0]
      return { volume: element.volume, paused: element.paused, muted: element.muted, readyState: element.readyState,
        trackMuted: track?.muted ?? null }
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
  for (const page of [adminPage, guestPage]) {
    for (const peerId of [virtualC.id, virtualD.id]) {
      await until('browser audio element for ' + peerId, async () => {
        const state = await audioState(page, peerId)
        return Boolean(state && !state.paused && !state.muted && state.readyState >= 2 && state.volume > 0)
      })
    }
  }

  const entryByName = name => [...ts3C.view.clients.values()].find(entry => entry.nickname === name)
  const bridgeWebA = entryByName('Web A')
  const bridgeWebB = entryByName('Web B')
  if (!bridgeWebA || !bridgeWebB) throw new Error('bridge TS3 identities missing')
  await until('TS3 C and D receive audio from both browser pages', async () => {
    return [heardC, heardD].every(heard => [bridgeWebA.id, bridgeWebB.id].every(sender => {
      const item = heard.get(sender)
      return item && item.frames >= 10 && item.energy > 100000
    }))
  })

  await adminPage.locator('.tree-member').filter({ hasText: 'TS3 C' }).first().click()
  await expect(adminPage.locator('.member-details')).toContainText('TS3 C')
  const cBeforeMute = await audioState(adminPage, virtualC.id)
  const dBeforeMute = await audioState(adminPage, virtualD.id)
  const bBeforeMute = await audioState(guestPage, virtualC.id)
  if (!cBeforeMute || !dBeforeMute || !bBeforeMute) throw new Error('missing browser audio before mute')
  await adminPage.getByRole('button', { name: '本地静音', exact: true }).click()
  await expect.poll(async () => (await audioState(adminPage, virtualC.id))?.volume ?? -1, { timeout: 5000 }).toBe(0)
  if (!((await audioState(guestPage, virtualC.id))?.volume > 0)) throw new Error('Web B was affected by Web A local mute')
  if (!((await audioState(adminPage, virtualD.id))?.volume > 0)) throw new Error('Web A local mute hit TS3 D')

  const beforeNativeFrames = [bridgeWebA.id, bridgeWebB.id].reduce((sum, id) => sum + (heardC.get(id)?.frames || 0), 0)
  await sleep(1500)
  const afterNativeFrames = [bridgeWebA.id, bridgeWebB.id].reduce((sum, id) => sum + (heardC.get(id)?.frames || 0), 0)
  if (!(afterNativeFrames > beforeNativeFrames)) throw new Error('local mute on Web A stopped TS3 C from receiving browser audio')

  await adminPage.getByRole('button', { name: '取消本地静音', exact: true }).click()
  await expect.poll(async () => (await audioState(adminPage, virtualC.id))?.volume ?? 0, { timeout: 5000 }).toBeGreaterThan(0)
  await adminPage.locator('.peer-volume input').evaluate(element => {
    element.value = '50'
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect.poll(async () => (await audioState(adminPage, virtualC.id))?.volume ?? -1, { timeout: 5000 }).toBeCloseTo(0.5, 2)
  if (!((await audioState(guestPage, virtualC.id))?.volume > 0.9)) throw new Error('Web A member volume affected Web B')
  if (!((await audioState(adminPage, virtualD.id))?.volume > 0.9)) throw new Error('Web A TS3 C volume affected TS3 D')

  console.log('TS3 browser UI acceptance passed', JSON.stringify({ webA: webA.id, webB: webB.id, virtualC: virtualC.id, virtualD: virtualD.id }))

  // Fault isolation: crash the bridge abruptly and prove web P2P audio keeps flowing.
  const p2pBeforeA = await p2pPackets(adminPage)
  const p2pBeforeB = await p2pPackets(guestPage)
  if (!(p2pBeforeA > 0 && p2pBeforeB > 0)) throw new Error('P2P audio not established before bridge crash')
  bridge.kill('SIGKILL')
  await waitExit(bridge)
  await expect(adminPage.locator('footer')).toContainText('已连接语音', { timeout: 5000 })
  await expect(guestPage.locator('footer')).toContainText('已连接语音', { timeout: 5000 })
  await until('Web A/B P2P audio continues after bridge crash', async () => {
    const a = await p2pPackets(adminPage)
    const b = await p2pPackets(guestPage)
    return a > p2pBeforeA + 5 && b > p2pBeforeB + 5
  }, 15000)
  await until('bridge virtual members vanish after abrupt stop without cleanup', async () => {
    const current = await (await fetch(QUIETZONE_URL + '/api/tree')).json()
    return current.members.length === 2 && current.members.every(item => !item.bridge)
  }, 25000)
  for (const page of [adminPage, guestPage]) {
    for (const name of ['TS3 C', 'TS3 D']) {
      await until(name + ' removed from UI after bridge crash', async () => (await page.locator('.tree-member').filter({ hasText: name }).count()) === 0, 8000)
    }
  }
  const afterLeaseA = await p2pPackets(adminPage)
  const afterLeaseB = await p2pPackets(guestPage)
  await until('P2P audio still flows after bridge lease expiry', async () => {
    return (await p2pPackets(adminPage)) > afterLeaseA + 5 && (await p2pPackets(guestPage)) > afterLeaseB + 5
  }, 15000)
  bridge = startBridge()
  await until('bridge reconnects with stable virtual member IDs', async () => {
    snapshot = await (await fetch(QUIETZONE_URL + '/api/tree')).json()
    if (snapshot.members.length !== 4) return false
    const c = snapshot.members.find(item => item.name === 'TS3 C')
    const d = snapshot.members.find(item => item.name === 'TS3 D')
    return Boolean(c?.bridge && d?.bridge && c.id === virtualC.id && d.id === virtualD.id)
  }, 70000)
  for (const page of [adminPage, guestPage]) {
    for (const name of ['TS3 C', 'TS3 D']) {
      await expect(page.locator('.tree-member').filter({ hasText: name }).first()).toBeVisible({ timeout: 10000 })
    }
    for (const peerId of [virtualC.id, virtualD.id]) {
      await until('browser audio restored for ' + peerId, async () => {
        const state = await audioState(page, peerId)
        return Boolean(state && !state.paused && !state.muted && state.readyState >= 2 && state.volume > 0)
      }, 30000)
    }
  }
  await until('one bridged TS3 client per web member after restart', async () => {
    const names = [...ts3C.view.clients.values()].map(entry => entry.nickname)
    return names.filter(name => name === 'Web A').length === 1 && names.filter(name => name === 'Web B').length === 1
  }, 25000)
  const restartedWebA = entryByName('Web A')
  const restartedWebB = entryByName('Web B')
  if (!restartedWebA || !restartedWebB) throw new Error('restarted bridge TS3 identities missing')
  await until('TS3 C/D receive browser audio after bridge restart', async () => {
    return [heardC, heardD].every(heard => [restartedWebA.id, restartedWebB.id].every(sender => {
      const item = heard.get(sender)
      return item && item.frames >= 5 && item.energy > 100000
    }))
  }, 30000)
  console.log('bridge crash isolation and recovery passed', JSON.stringify({ webA: webA.id, webB: webB.id, virtualC: virtualC.id, virtualD: virtualD.id }))
} catch (error) {
  const detail = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 3500)
  console.log('::error title=TS3 browser UI::' + detail)
  throw error
} finally {
  stop = true
  await Promise.allSettled(pumps)
  for (const client of [ts3C, ts3D]) await client?.disconnect().catch(() => {})
  for (const decoder of nativeDecoders.values()) { try { decoder.close() } catch {} }
  await browser?.close().catch(() => {})
  for (const child of children.reverse()) { try { child.kill('SIGTERM') } catch {} }
  await sleep(300)
  if (identityFile) rmSync(identityFile, { force: true })
  if (channelMapFile) rmSync(channelMapFile, { force: true })
}
