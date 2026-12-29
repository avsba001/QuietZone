import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as joinPath } from 'node:path'
import {
  AudioFrame, AudioSource, AudioStream, LocalAudioTrack, Room, RoomEvent,
  TrackKind, TrackPublishOptions, TrackSource, dispose,
} from '@livekit/rtc-node'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'
import { Codec } from '@honeybbq/teamspeak'
import { IdentityStore } from '../src/identity-store.mjs'
import { QuietZoneApi } from '../src/quietzone.mjs'
import { TeamspeakGateway } from '../src/ts3-gateway.mjs'
import { TeamspeakQuery } from '../src/ts3-query.mjs'
import { ChannelSync } from '../src/channel-sync.mjs'
import { PresenceBridge } from '../src/bridge.mjs'
import { AudioBridge } from '../src/audio-bridge.mjs'
import { OpusCodec } from '../src/audio-codec.mjs'

const TS3_ADDR = process.env.TS3_ADDR
const QZ_URL = process.env.QZ_URL
const BRIDGE_TOKEN = process.env.QZ_BRIDGE_TOKEN
const LIVEKIT_URL = process.env.LIVEKIT_URL
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET
const TS3_QUERY_HOST = process.env.TS3_QUERY_HOST
const TS3_QUERY_PORT = process.env.TS3_QUERY_PORT
const TS3_QUERY_USER = process.env.TS3_QUERY_USER
const TS3_QUERY_PASSWORD = process.env.TS3_QUERY_PASSWORD
const enabled = Boolean(TS3_ADDR && QZ_URL && BRIDGE_TOKEN && LIVEKIT_URL && LIVEKIT_API_KEY && LIVEKIT_API_SECRET &&
  TS3_QUERY_HOST && TS3_QUERY_PORT && TS3_QUERY_USER && TS3_QUERY_PASSWORD)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const SAMPLES = 960

function toneFrame (frequency, startSample) {
  const data = new Int16Array(SAMPLES)
  for (let i = 0; i < SAMPLES; i++) data[i] = Math.round(9000 * Math.sin(2 * Math.PI * frequency * (startSample + i) / 48000))
  return new AudioFrame(data, 48000, 1, SAMPLES)
}

function energy (pcm) {
  let sum = 0
  for (const sample of pcm) sum += sample * sample
  return pcm.length ? sum / pcm.length : 0
}

async function until (label, check, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(300)
  }
  throw new Error('timed out waiting for ' + label + (lastError ? ': ' + lastError.message : ''))
}

test('audio and presence stay isolated between mapped QuietZone channels', { skip: enabled ? false : 'channel audio environment is required' }, async () => {
  const qz = new QuietZoneApi({ baseUrl: QZ_URL, token: BRIDGE_TOKEN })
  const directory = mkdtempSync(joinPath(tmpdir(), 'qz-ts3-audio-channels-'))
  const tokens = []
  const rooms = []
  const publishers = []
  const natives = []
  const pumps = []
  const nativeDecoders = new Map()
  const ts3Heard = new Map()
  const webHeard = new Map()
  const row = (container, sender) => {
    const rows = container.get(sender) || { frames: 0, energy: 0 }
    container.set(sender, rows)
    return rows
  }
  let bridge, audio, query, channelSync, keepAlive
  let stop = false

  async function joinWeb (name, channel) {
    const joined = await fetch(QZ_URL + '/api/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    })
    if (joined.status !== 200) throw new Error('join: ' + joined.status + ' ' + await joined.text())
    const { token } = await joined.json()
    tokens.push(token)
    if (channel !== 1) {
      const moved = await fetch(QZ_URL + '/api/switch', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel }),
      })
      if (moved.status !== 200) throw new Error('switch: ' + moved.status + ' ' + await moved.text())
    }
    const tree = await (await fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + token } })).json()
    const voiceResponse = await fetch(QZ_URL + '/api/voice', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel }),
    })
    if (voiceResponse.status !== 200) throw new Error('voice: ' + voiceResponse.status + ' ' + await voiceResponse.text())
    const voice = await voiceResponse.json()
    const room = new Room()
    const heard = new Map()
    webHeard.set(name, heard)
    room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
      if (track.kind !== TrackKind.KIND_AUDIO) return
      const peer = participant.identity.split('-')[0]
      const reader = new AudioStream(track, { sampleRate: 48000, numChannels: 1, frameSizeMs: 20 }).getReader()
      void (async () => {
        try {
          for (;;) {
            const { value: frame, done } = await reader.read()
            if (done) break
            const item = row(heard, peer)
            item.frames++
            item.energy += energy(frame.data)
          }
        } catch {}
      })()
    })
    await room.connect(voice.url || LIVEKIT_URL, voice.token, { autoSubscribe: true, dynacast: false })
    rooms.push(room)
    const source = new AudioSource(48000, 1)
    const track = LocalAudioTrack.createAudioTrack('microphone', source)
    const options = new TrackPublishOptions()
    options.source = TrackSource.SOURCE_MICROPHONE
    await room.localParticipant.publishTrack(track, options)
    publishers.push({ name, room, source, track })
    return { name, token, memberId: tree.self, room, heard }
  }

  try {
    const webA = await joinWeb('Web A', 1)
    const webB = await joinWeb('Web B', 2)
    keepAlive = setInterval(() => {
      for (const token of tokens) fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + token } }).catch(() => {})
    }, 3000)

    query = new TeamspeakQuery({ host: TS3_QUERY_HOST, port: TS3_QUERY_PORT, username: TS3_QUERY_USER, password: TS3_QUERY_PASSWORD })
    channelSync = new ChannelSync({ query, mapFile: joinPath(directory, 'channels.json') })
    const gateway = new TeamspeakGateway({ address: TS3_ADDR, identityStore: new IdentityStore(joinPath(directory, 'identities.json')) })
    bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, channelSync, connectDelayMs: 800, sleep })
    audio = new AudioBridge({ presence: bridge, livekitUrl: LIVEKIT_URL, apiKey: LIVEKIT_API_KEY, apiSecret: LIVEKIT_API_SECRET, log: console })
    await audio.start()
    bridge.afterTick = () => audio.sync()
    await until('bridge maps two channels and creates two bridged web clients', async () => {
      await bridge.tick()
      return bridge.clients.size === 2 && bridge.activeChannels.includes(1) && bridge.activeChannels.includes(2) && channelSync.channelMap.has(2)
    })
    const ts3Channel1 = channelSync.channelMap.get(1)
    const ts3Channel2 = channelSync.channelMap.get(2)
    assert.notEqual(ts3Channel1, ts3Channel2)

    async function connectNative (name) {
      const client = new Client(generateIdentitySync(8), TS3_ADDR, name)
      await client.connect({ signal: AbortSignal.timeout(15_000) })
      await client.view.whenReady({ signal: AbortSignal.timeout(15_000) })
      const heard = new Map()
      ts3Heard.set(client.clientID, heard)
      client.on('voiceData', event => {
        if (event.whisper || event.data.length === 0) return
        try {
          let decoder = nativeDecoders.get(client.clientID + ':' + event.clientID)
          if (!decoder) { decoder = new OpusCodec(); nativeDecoders.set(client.clientID + ':' + event.clientID, decoder) }
          const item = row(heard, event.clientID)
          item.frames++
          item.energy += energy(decoder.decodePacket(event.data))
        } catch {}
      })
      natives.push(client)
      return client
    }
    const ts3C = await connectNative('TS3 C')
    await sleep(900)
    const ts3D = await connectNative('TS3 D')
    await query.moveClient(ts3D.clientID, ts3Channel2)
    await until('TS3 users appear in their own QuietZone channels', async () => {
      await bridge.tick()
      return (await qz.snapshot()).members.some(member => member.name === 'TS3 C' && member.channel === 1 && member.bridge) &&
        (await qz.snapshot()).members.some(member => member.name === 'TS3 D' && member.channel === 2 && member.bridge)
    })
    const virtualC = bridge.nativeByClientID.get(ts3C.clientID)
    const virtualD = bridge.nativeByClientID.get(ts3D.clientID)
    assert.ok(virtualC && virtualD && virtualC !== virtualD)
    const bridgeClientA = bridge.clients.get(webA.memberId).clientID
    const bridgeClientB = bridge.clients.get(webB.memberId).clientID
    const mapped = await query.channels()
    assert.equal((await query.clients()).find(client => client.id === bridgeClientA)?.channelID, ts3Channel1)
    assert.equal((await query.clients()).find(client => client.id === bridgeClientB)?.channelID, ts3Channel2)
    assert.equal(mapped.find(channel => channel.name === '交流区')?.id, ts3Channel2)

    let sample = 0
    function startWebPump (publisher, frequency) {
      pumps.push((async () => {
        while (!stop) {
          await publisher.source.captureFrame(toneFrame(frequency, sample))
          sample += SAMPLES
          await sleep(20)
        }
      })())
    }
    startWebPump(publishers[0], 440)
    startWebPump(publishers[1], 660)

    await until('each TS3 user hears only the web member in its own channel', async () => {
      const a = ts3Heard.get(ts3C.clientID)?.get(bridgeClientA)
      const b = ts3Heard.get(ts3D.clientID)?.get(bridgeClientB)
      const cHeardB = ts3Heard.get(ts3C.clientID)?.get(bridgeClientB)
      const dHeardA = ts3Heard.get(ts3D.clientID)?.get(bridgeClientA)
      return a && b && a.frames >= 10 && b.frames >= 10 && a.energy / a.frames > 1000 && b.energy / b.frames > 1000 && !cHeardB && !dHeardA
    })
    await sleep(1500)
    assert.equal(ts3Heard.get(ts3C.clientID).has(bridgeClientB), false, 'TS3 C must not hear Web B across channels')
    assert.equal(ts3Heard.get(ts3D.clientID).has(bridgeClientA), false, 'TS3 D must not hear Web A across channels')

    for (const [client, frequency] of [[ts3C, 880], [ts3D, 1100]]) {
      pumps.push((async () => {
        const encoder = new OpusCodec()
        nativeDecoders.set('pump:' + client.clientID, encoder)
        let offset = 0
        while (!stop) {
          const pcm = new Int16Array(SAMPLES)
          for (let i = 0; i < SAMPLES; i++) pcm[i] = Math.round(9000 * Math.sin(2 * Math.PI * frequency * (offset + i) / 48000))
          offset += SAMPLES
          client.sendVoice(encoder.encodeFrame(pcm), Codec.OpusVoice)
          await sleep(20)
        }
      })())
    }

    await until('each web room receives only the TS3 user from its own channel', async () => {
      const a = webA.heard.get(virtualC)
      const b = webB.heard.get(virtualD)
      const aHasD = webA.heard.get(virtualD)
      const bHasC = webB.heard.get(virtualC)
      return a && b && a.frames >= 10 && b.frames >= 10 && a.energy / a.frames > 1000 && b.energy / b.frames > 1000 && !aHasD && !bHasC
    })
    await sleep(1500)
    assert.equal(webA.heard.has(virtualD), false, 'Web A must not receive TS3 D from another channel')
    assert.equal(webB.heard.has(virtualC), false, 'Web B must not receive TS3 C from another channel')
    assert.equal(ts3Heard.get(ts3C.clientID).has(bridgeClientA), true)
    assert.equal(ts3Heard.get(ts3D.clientID).has(bridgeClientB), true)
    console.log('channel audio isolation passed', JSON.stringify({ ts3Channel1, ts3Channel2, virtualC, virtualD }))
  } catch (error) {
    const detail = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 3500)
    console.log('::error title=TS3 channel audio integration::' + detail)
    throw error
  } finally {
    clearInterval(keepAlive)
    stop = true
    await Promise.allSettled(pumps)
    await audio?.stop().catch(() => {})
    await bridge?.stop().catch(() => {})
    await query?.close().catch(() => {})
    for (const client of natives) await client.disconnect().catch(() => {})
    for (const publisher of publishers) {
      await publisher.track?.close().catch(() => {})
      await publisher.source?.close().catch(() => {})
    }
    for (const room of rooms) await room.disconnect().catch(() => {})
    for (const decoder of nativeDecoders.values()) { try { decoder.close() } catch {} }
    await sleep(150)
    await dispose().catch(() => {})
    for (const token of tokens) {
      await fetch(QZ_URL + '/api/leave', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {})
    }
    rmSync(directory, { recursive: true, force: true })
  }
})
