import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AudioFrame, AudioSource, AudioStream, LocalAudioTrack, Room, RoomEvent,
  TrackKind, TrackPublishOptions, TrackSource, dispose,
} from '@livekit/rtc-node'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'
import { Codec } from '@honeybbq/teamspeak'
import { IdentityStore } from '../src/identity-store.mjs'
import { QuietZoneApi } from '../src/quietzone.mjs'
import { TeamspeakGateway } from '../src/ts3-gateway.mjs'
import { PresenceBridge } from '../src/bridge.mjs'
import { AudioBridge } from '../src/audio-bridge.mjs'
import { OpusCodec } from '../src/audio-codec.mjs'

const TS3_ADDR = process.env.TS3_ADDR
const QZ_URL = process.env.QZ_URL
const BRIDGE_TOKEN = process.env.QZ_BRIDGE_TOKEN
const LIVEKIT_URL = process.env.LIVEKIT_URL
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET
const enabled = Boolean(TS3_ADDR && QZ_URL && BRIDGE_TOKEN && LIVEKIT_URL && LIVEKIT_API_KEY && LIVEKIT_API_SECRET)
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

test('web LiveKit audio reaches TS3 and a native TS3 speaker arrives as a LiveKit participant', { skip: enabled ? false : 'audio integration environment is required' }, async () => {
  const qz = new QuietZoneApi({ baseUrl: QZ_URL, token: BRIDGE_TOKEN })
  const directory = mkdtempSync(join(tmpdir(), 'qz-ts3-audio-'))
  const tokens = []
  let bridge, audio, gateway, webRoom, native, webSource, webTrack, keepAlive
  let pumpWeb, pumpNative, codec, nativeDecoder, stop = false

  try {
    const joinResponse = await fetch(QZ_URL + '/api/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Web A' }),
    })
    if (joinResponse.status !== 200) throw new Error('join: ' + joinResponse.status + ' ' + await joinResponse.text())
    const { token: webSession } = await joinResponse.json()
    tokens.push(webSession)
    keepAlive = setInterval(() => {
      fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + webSession } }).catch(() => {})
    }, 1500)

    const tree = await (await fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + webSession } })).json()
    const webId = tree.self
    assert.ok(webId, 'join returns a member id through /api/tree self')
    assert.equal(tree.voice, true, 'QuietZone test server must have LiveKit configured')

    const voiceResponse = await fetch(QZ_URL + '/api/voice', {
      method: 'POST', headers: { Authorization: 'Bearer ' + webSession, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 1 }),
    })
    if (voiceResponse.status !== 200) throw new Error('voice: ' + voiceResponse.status + ' ' + await voiceResponse.text())
    const voice = await voiceResponse.json()

    const framesByPeer = new Map()
    webRoom = new Room()
    webRoom.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
      if (track.kind !== TrackKind.KIND_AUDIO) return
      const peer = participant.identity.split('-')[0]
      const reader = new AudioStream(track, { sampleRate: 48000, numChannels: 1, frameSizeMs: 20 }).getReader()
      void (async () => {
        try {
          for (;;) {
            const { value: frame, done } = await reader.read()
            if (done) break
            const row = framesByPeer.get(peer) || { frames: 0, energy: 0 }
            row.frames++
            row.energy += energy(frame.data)
            framesByPeer.set(peer, row)
          }
        } catch {}
      })()
    })
    await webRoom.connect(voice.url || LIVEKIT_URL, voice.token, { autoSubscribe: true, dynacast: false })

    webSource = new AudioSource(48000, 1)
    webTrack = LocalAudioTrack.createAudioTrack('microphone', webSource)
    const publishOptions = new TrackPublishOptions()
    publishOptions.source = TrackSource.SOURCE_MICROPHONE
    await webRoom.localParticipant.publishTrack(webTrack, publishOptions)

    gateway = new TeamspeakGateway({ address: TS3_ADDR, identityStore: new IdentityStore(join(directory, 'identities.json')) })
    bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, connectDelayMs: 800, sleep })
    await until('presence bridge connects Web A to TS3', async () => (await bridge.tick()).webMembers === 1)
    assert.ok(bridge.clients.get(webId), 'bridge owns a TS3 identity for Web A')

    audio = new AudioBridge({ presence: bridge, livekitUrl: LIVEKIT_URL, apiKey: LIVEKIT_API_KEY, apiSecret: LIVEKIT_API_SECRET, log: console })
    await audio.start()
    bridge.afterTick = () => audio.sync()
    await audio.sync()

    await sleep(900)
    native = new Client(generateIdentitySync(8), TS3_ADDR, 'TS3 C')
    await native.connect({ signal: AbortSignal.timeout(15_000) })
    await native.view.whenReady({ signal: AbortSignal.timeout(15_000) })

    let virtualId
    await until('presence bridge maps TS3 C to a virtual member', async () => {
      await bridge.tick()
      virtualId = bridge.nativeByClientID.get(native.clientID)
      return Boolean(virtualId && bridge.virtualMembers.some(member => member.id === virtualId && member.name === 'TS3 C'))
    })
    assert.ok(virtualId)

    let webToTs3Frames = 0
    let webToTs3Energy = 0
    nativeDecoder = new OpusCodec()
    native.on('voiceData', event => {
      if (event.whisper || event.data.length === 0) return
      const owner = bridge.clients.get(webId)
      if (!owner || event.clientID !== owner.clientID) return
      try {
        const pcm = nativeDecoder.decodePacket(event.data)
        webToTs3Frames++
        webToTs3Energy += energy(pcm)
      } catch {}
    })

    let webSample = 0
    pumpWeb = (async () => {
      for (let i = 0; i < 1500 && !stop; i++) {
        await webSource.captureFrame(toneFrame(440, webSample))
        webSample += SAMPLES
        await sleep(20)
      }
    })()
    pumpNative = (async () => {
      codec = new OpusCodec()
      let sample = 0
      for (let i = 0; i < 1500 && !stop; i++) {
        const pcm = new Int16Array(SAMPLES)
        for (let j = 0; j < SAMPLES; j++) pcm[j] = Math.round(9000 * Math.sin(2 * Math.PI * 880 * (sample + j) / 48000))
        sample += SAMPLES
        native.sendVoice(codec.encodeFrame(pcm), Codec.OpusVoice)
        await sleep(20)
      }
    })()

    await until('Web A audio is relayed by the bridge TS3 identity to native TS3 C', async () => {
      return webToTs3Frames >= 10 && webToTs3Energy / webToTs3Frames > 1000
    })
    await until('native TS3 C audio is published as its own LiveKit participant', async () => {
      const row = framesByPeer.get(virtualId)
      return Boolean(row && row.frames >= 10 && row.energy / row.frames > 1000)
    })
    console.log('audio bridge verified', JSON.stringify({ webId, virtualId, webToTs3Frames, livekitFrames: framesByPeer.get(virtualId).frames }))

    stop = true
    await Promise.allSettled([pumpWeb, pumpNative])
    await audio.stop()
    audio = undefined
    await bridge.stop()
    bridge = undefined
    assert.equal((await qz.snapshot()).members.some(member => member.id === virtualId), false)
  } catch (error) {
    const detail = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 3500)
    console.log('::error title=TS3 audio integration::' + detail)
    throw error
  } finally {
    clearInterval(keepAlive)
    stop = true
    if (pumpWeb || pumpNative) await Promise.allSettled([pumpWeb, pumpNative])
    await audio?.stop().catch(() => {})
    await bridge?.stop().catch(() => {})
    await webRoom?.disconnect().catch(() => {})
    await webTrack?.close().catch(() => {})
    await webSource?.close().catch(() => {})
    await native?.disconnect().catch(() => {})
    try { codec?.close() } catch {}
    try { nativeDecoder?.close() } catch {}
    await new Promise(resolve => setTimeout(resolve, 100))
    await dispose().catch(() => {})
    if (tokens.length) {
      for (const token of tokens) {
        await fetch(QZ_URL + '/api/leave', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {})
      }
    }
    rmSync(directory, { recursive: true, force: true })
  }
})
