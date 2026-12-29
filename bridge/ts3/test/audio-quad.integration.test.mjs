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
    await sleep(200)
  }
  throw new Error('timed out waiting for ' + label + (lastError ? ': ' + lastError.message : ''))
}

test('2 web + 2 TS3 users get independent audio tracks and per-listener mute stays local', { skip: enabled ? false : 'audio integration environment is required' }, async () => {
  const qz = new QuietZoneApi({ baseUrl: QZ_URL, token: BRIDGE_TOKEN })
  const directory = mkdtempSync(joinPath(tmpdir(), 'qz-ts3-audio-quad-'))
  const tokens = []
  const webRooms = []
  const webPublishers = []
  const natives = []
  const audioDecoders = new Set()
  const nativeDecoders = new Map()
  const pumps = []
  let bridge, audio, gateway, keepAlive
  let stop = false
  let debugState = () => ({})

  const webHeard = new Map()
  const ts3Heard = new Map()
  const row = (container, sender) => {
    const rows = container.get(sender) || { frames: 0, energy: 0 }
    container.set(sender, rows)
    return rows
  }

  try {
    async function joinWeb (name) {
      const joined = await fetch(QZ_URL + '/api/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      })
      if (joined.status !== 200) throw new Error('join: ' + joined.status + ' ' + await joined.text())
      const { token } = await joined.json()
      tokens.push(token)
      const tree = await (await fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + token } })).json()
      if (!tree.self) throw new Error('join returned no member id')
      const voiceResponse = await fetch(QZ_URL + '/api/voice', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 1 }),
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
      webRooms.push(room)
      const source = new AudioSource(48000, 1)
      const track = LocalAudioTrack.createAudioTrack('microphone', source)
      webPublishers.push({ room, source, track })
      const options = new TrackPublishOptions()
      options.source = TrackSource.SOURCE_MICROPHONE
      await room.localParticipant.publishTrack(track, options)
      return { name, token, memberId: tree.self, room, source, heard }
    }

    const webA = await joinWeb('Web A')
    const webB = await joinWeb('Web B')
    keepAlive = setInterval(() => {
      for (const token of tokens) fetch(QZ_URL + '/api/tree', { headers: { Authorization: 'Bearer ' + token } }).catch(() => {})
    }, 1500)

    gateway = new TeamspeakGateway({ address: TS3_ADDR, identityStore: new IdentityStore(joinPath(directory, 'identities.json')) })
    bridge = new PresenceBridge({ quietzone: qz, gateway, channelId: 1, connectDelayMs: 800, sleep })
    await until('bridge connects both web members to TS3', async () => (await bridge.tick()).webMembers === 2)
    assert.notEqual(bridge.clients.get(webA.memberId)?.clientID, bridge.clients.get(webB.memberId)?.clientID)

    audio = new AudioBridge({ presence: bridge, livekitUrl: LIVEKIT_URL, apiKey: LIVEKIT_API_KEY, apiSecret: LIVEKIT_API_SECRET, log: console })
    await audio.start()
    bridge.afterTick = () => audio.sync()
    await audio.sync()

    await sleep(900)
    async function connectNative (name) {
      const client = new Client(generateIdentitySync(8), TS3_ADDR, name)
      await client.connect({ signal: AbortSignal.timeout(15_000) })
      await client.view.whenReady({ signal: AbortSignal.timeout(15_000) })
      natives.push(client)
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
      return client
    }
    const ts3C = await connectNative('TS3 C')
    await sleep(900)
    const ts3D = await connectNative('TS3 D')

    const virtualIds = new Map()
    await until('bridge maps both TS3 users to independent virtual members', async () => {
      await bridge.tick()
      virtualIds.set('TS3 C', bridge.nativeByClientID.get(ts3C.clientID))
      virtualIds.set('TS3 D', bridge.nativeByClientID.get(ts3D.clientID))
      return Boolean(virtualIds.get('TS3 C') && virtualIds.get('TS3 D') && bridge.virtualMembers.length === 2)
    })
    const virtualC = virtualIds.get('TS3 C')
    const virtualD = virtualIds.get('TS3 D')
    assert.notEqual(virtualC, virtualD)
    const bridgeClientA = bridge.clients.get(webA.memberId).clientID
    const bridgeClientB = bridge.clients.get(webB.memberId).clientID
    const brief = heard => Object.fromEntries([...heard].map(([key, value]) => [key, { frames: value.frames, avg: Math.round(value.energy / Math.max(1, value.frames)) }]))
    debugState = () => ({
      webA: brief(webA.heard), webB: brief(webB.heard),
      ts3C: brief(ts3Heard.get(ts3C.clientID)), ts3D: brief(ts3Heard.get(ts3D.clientID)),
      publishers: [...audio.publishers].map(([id, pub]) => ({ id, source: Boolean(pub.source), room: Boolean(pub.room), closed: pub.closed })),
      audioStats: [...audio.stats].map(([id, st]) => ({ id, received: st.receivedFrames, frames: st.decodedFrames, avg: Math.round(st.decodedEnergy / Math.max(1, st.decodedFrames)), captured: st.capturedFrames })),
      audioError: audio.lastError,
      bridgeClientA, bridgeClientB, virtualC, virtualD,
    })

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
    startWebPump(webPublishers[0], 440)
    startWebPump(webPublishers[1], 660)

    await until('TS3 C and D each hear both independent TS3 identities for Web A/B', async () => {
      return [ts3C.clientID, ts3D.clientID].every(listener => [bridgeClientA, bridgeClientB].every(sender => {
        const item = ts3Heard.get(listener)?.get(sender)
        return item && item.frames >= 10 && item.energy / item.frames > 1000
      }))
    })

    const nativePumps = []
    for (const [client, frequency] of [[ts3C, 880], [ts3D, 1100]]) {
      nativePumps.push((async () => {
        const encoder = new OpusCodec()
        audioDecoders.add(encoder)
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
    pumps.push(...nativePumps)

    await until('Web A and B each receive two distinct TS3-origin LiveKit tracks', async () => {
      return [webA, webB].every(user => [virtualC, virtualD].every(peer => {
        const item = user.heard.get(peer)
        return item && item.frames >= 10 && item.energy / item.frames > 1000
      }))
    })
    assert.equal(webA.heard.has(virtualC), true)
    assert.equal(webA.heard.has(virtualD), true)
    assert.equal(webB.heard.has(virtualC), true)
    assert.equal(webB.heard.has(virtualD), true)
    assert.notEqual('' + bridgeClientA, '' + bridgeClientB)
    assert.ok(!ts3Heard.get(ts3C.clientID).has(ts3C.clientID))
    assert.ok(!ts3Heard.get(ts3D.clientID).has(ts3D.clientID))

    // Per-listener mute: disabling only Web A's subscription to TS3 C must not affect Web B.
    const publication = [...webA.room.remoteParticipants.get(virtualC + '-0').trackPublications.values()]
      .find(pub => pub.kind === TrackKind.KIND_AUDIO)
    assert.ok(publication, 'Web A has a remote publication for TS3 C')
    publication.setSubscribed(false)
    await sleep(800)
    const aBefore = webA.heard.get(virtualC)?.frames || 0
    const bBefore = webB.heard.get(virtualC)?.frames || 0
    await sleep(900)
    const aAfter = webA.heard.get(virtualC)?.frames || 0
    const bAfter = webB.heard.get(virtualC)?.frames || 0
    assert.equal(aAfter, aBefore, 'Web A stops receiving TS3 C after local unsubscribe')
    assert.ok(bAfter > bBefore, 'Web B still receives TS3 C')
    assert.ok((webA.heard.get(virtualD)?.frames || 0) > 0, 'muting C leaves D audible')
    console.log('2+2 audio verified', JSON.stringify({ bridgeClientA, bridgeClientB, virtualC, virtualD, mutedFor: 'Web A -> TS3 C' }))

    stop = true
    await Promise.allSettled(pumps)
    await audio.stop()
    audio = undefined
    await bridge.stop()
    bridge = undefined
    assert.equal((await qz.snapshot()).members.some(member => member.bridge), false)
  } catch (error) {
    let state = ''
    try { state = ' | STATE ' + JSON.stringify(debugState()) } catch {}
    const detail = (String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ') + state).slice(0, 3500)
    console.log('::error title=TS3 2+2 audio integration::' + detail)
    throw error
  } finally {
    clearInterval(keepAlive)
    stop = true
    await Promise.allSettled(pumps)
    await audio?.stop().catch(() => {})
    await bridge?.stop().catch(() => {})
    for (const room of webRooms) await room.disconnect().catch(() => {})
    for (const pub of webPublishers) {
      await pub.track?.close().catch(() => {})
      await pub.source?.close().catch(() => {})
    }
    for (const client of natives) await client.disconnect().catch(() => {})
    for (const decoder of nativeDecoders.values()) { try { decoder.close() } catch {} }
    for (const decoder of audioDecoders) { try { decoder.close() } catch {} }
    await sleep(100)
    await dispose().catch(() => {})
    for (const token of tokens) {
      await fetch(QZ_URL + '/api/leave', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {})
    }
    rmSync(directory, { recursive: true, force: true })
  }
})