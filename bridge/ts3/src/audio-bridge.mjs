import { randomUUID } from 'node:crypto'
import { AudioFrame, AudioSource, AudioStream, LocalAudioTrack, Room, RoomEvent, TrackKind, TrackPublishOptions, TrackSource } from '@livekit/rtc-node'
import { Codec } from '@honeybbq/teamspeak'
import { OPUS_CHANNELS, OPUS_FRAME_MS, OPUS_RATE, OpusCodec } from './audio-codec.mjs'
import { signLiveKitToken } from './livekit-token.mjs'

const silence = () => new Uint8Array(0)

export class AudioBridge {
  constructor ({ presence, livekitUrl, apiKey, apiSecret, log = console }) {
    this.presence = presence
    this.livekitUrl = livekitUrl
    this.apiKey = apiKey
    this.apiSecret = apiSecret
    this.log = log
    this.observer = null
    this.observerIdentity = 'bridge-' + randomUUID().slice(0, 12)
    this.listener = null
    this.ownClientIDs = new Set()
    this.webStreams = new Map()
    this.pendingWebTracks = new Map()
    this.publishers = new Map()
    this.speakerQueues = new Map()
    this.stats = new Map()
    this.lastError = null
    this.stopped = false
  }

  get roomName () {
    return 'quietzone-' + this.presence.channelId
  }

  token (identity, name, canPublish, canSubscribe) {
    return signLiveKitToken({
      apiKey: this.apiKey,
      apiSecret: this.apiSecret,
      room: this.roomName,
      identity,
      name,
      canPublish,
      canSubscribe,
    })
  }

  async start () {
    if (this.observer) return
    const room = new Room()
    this.observer = room
    room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (this.stopped || room !== this.observer || track.kind !== TrackKind.KIND_AUDIO) return
      const memberId = participant.identity.split('-')[0]
      if (this.presence.clients.has(memberId)) this.startWebTrack(track, memberId)
      else this.pendingWebTracks.set(track, memberId)
    })
    room.on(RoomEvent.TrackUnsubscribed, track => {
      this.pendingWebTracks.delete(track)
      const state = this.webStreams.get(track)
      if (state) void this.stopWebTrack(state, true)
    })
    await room.connect(this.livekitUrl, this.token(this.observerIdentity, 'QuietZone TS3 Bridge', false, true), {
      autoSubscribe: true,
      dynacast: false,
    })
  }

  startWebTrack (track, memberId) {
    if (this.webStreams.has(track)) return
    const stream = new AudioStream(track, {
      sampleRate: OPUS_RATE,
      numChannels: OPUS_CHANNELS,
      frameSizeMs: OPUS_FRAME_MS,
    })
    const state = { track, memberId, reader: stream.getReader(), codec: new OpusCodec(), closed: false, task: null }
    this.webStreams.set(track, state)
    state.task = this.pumpWebTrack(state)
  }

  async pumpWebTrack (state) {
    try {
      while (!state.closed && !this.stopped) {
        const { value: frame, done } = await state.reader.read()
        if (done || state.closed) break
        const handle = this.presence.clients.get(state.memberId)
        if (!handle) continue
        const packet = state.codec.encodeFrame(frame.data)
        handle.client.sendVoice(packet, Codec.OpusVoice)
      }
    } catch (error) {
      if (!state.closed && !this.stopped) this.log.error?.('TS3 web→TS3 audio error:', error?.message || error)
    } finally {
      if (this.webStreams.get(state.track) === state) this.webStreams.delete(state.track)
      state.codec.close()
      if (!state.closed) {
        try { this.presence.clients.get(state.memberId)?.client.sendVoice(silence(), Codec.OpusVoice) } catch {}
      }
    }
  }

  async stopWebTrack (state, sendEnd) {
    if (state.closed) return
    state.closed = true
    await state.reader.cancel().catch(() => {})
    await state.task?.catch(() => {})
    if (sendEnd) {
      try { this.presence.clients.get(state.memberId)?.client.sendVoice(silence(), Codec.OpusVoice) } catch {}
    }
  }

  async sync () {
    if (this.stopped || !this.observer) return
    for (const [track, memberId] of [...this.pendingWebTracks]) {
      if (!this.presence.clients.has(memberId)) continue
      this.pendingWebTracks.delete(track)
      this.startWebTrack(track, memberId)
    }
    const handles = [...this.presence.clients.values()]
    this.ownClientIDs = new Set(handles.map(handle => handle.clientID))
    const leader = [...handles].sort((a, b) => String(a.memberId).localeCompare(String(b.memberId)))[0] || null
    if (this.listener?.handle !== leader) {
      this.listener?.off()
      this.listener = null
      if (leader) {
        const off = leader.client.on('voiceData', event => this.onTs3Voice(event))
        this.listener = { handle: leader, off }
      }
    }
    const wanted = new Set(this.presence.virtualMembers.map(member => member.id))
    for (const id of [...this.publishers.keys()]) {
      if (!wanted.has(id)) await this.closePublisher(id)
    }
    for (const id of [...this.speakerQueues.keys()]) {
      if (!wanted.has(id)) this.speakerQueues.delete(id)
    }
  }

  onTs3Voice (event) {
    if (this.stopped || event.whisper) return
    if (event.codec !== Codec.OpusVoice && event.codec !== Codec.OpusMusic) return
    if (!event.data?.length) return
    if (this.ownClientIDs.has(event.clientID)) return
    const virtualId = this.presence.nativeByClientID.get(event.clientID)
    if (!virtualId) return
    let stat = this.stats.get(virtualId)
    if (!stat) { stat = { receivedFrames: 0, decodedFrames: 0, decodedEnergy: 0, capturedFrames: 0 }; this.stats.set(virtualId, stat) }
    stat.receivedFrames++
    let queue = this.speakerQueues.get(virtualId)
    if (!queue) {
      queue = { packets: [], pumping: false }
      this.speakerQueues.set(virtualId, queue)
    }
    if (queue.packets.length >= 50) return
    queue.packets.push(event.data)
    if (!queue.pumping) {
      queue.pumping = true
      void this.pumpTs3Queue(virtualId, queue)
    }
  }

  async pumpTs3Queue (virtualId, queue) {
    try {
      while (queue.packets.length && !this.stopped) {
        const packet = queue.packets.shift()
        const publisher = await this.ensurePublisher(virtualId)
        if (!publisher) {
          queue.packets.length = 0
          break
        }
        const pcm = publisher.decoder.decodePacket(packet)
        let stat = this.stats.get(virtualId)
        if (!stat) { stat = { receivedFrames: 0, decodedFrames: 0, decodedEnergy: 0, capturedFrames: 0 }; this.stats.set(virtualId, stat) }
        stat.decodedFrames++
        for (let i = 0; i < pcm.length; i++) stat.decodedEnergy += pcm[i] * pcm[i]
        await publisher.source.captureFrame(new AudioFrame(pcm, OPUS_RATE, OPUS_CHANNELS, pcm.length))
        stat.capturedFrames++
      }
    } catch (error) {
      queue.packets.length = 0
      this.lastError = String(error?.stack || error).slice(0, 500)
      if (!this.stopped) this.log.error?.('TS3→LiveKit audio error:', error?.message || error)
    } finally {
      queue.pumping = false
      if (queue.packets.length && !this.stopped) {
        queue.pumping = true
        void this.pumpTs3Queue(virtualId, queue)
      }
    }
  }

  async ensurePublisher (virtualId) {
    const existing = this.publishers.get(virtualId)
    if (existing) return await existing.ready
    const virtual = this.presence.virtualMembers.find(member => member.id === virtualId)
    if (!virtual) return null
    const publisher = { virtualId, closed: false, decoder: new OpusCodec(), source: null, track: null, room: null }
    publisher.ready = this.connectPublisher(publisher, virtual)
    this.publishers.set(virtualId, publisher)
    try {
      await publisher.ready
      return publisher
    } catch (error) {
      this.lastError = String(error?.stack || error).slice(0, 500)
      if (this.publishers.get(virtualId) === publisher) this.publishers.delete(virtualId)
      publisher.decoder.close()
      if (!this.stopped) this.log.error?.('TS3 LiveKit publisher connect failed:', error?.message || error)
      return null
    }
  }

  async connectPublisher (publisher, virtual) {
    const room = new Room()
    publisher.room = room
    await room.connect(this.livekitUrl, this.token(virtual.id + '-0', virtual.name, true, false), {
      autoSubscribe: false,
      dynacast: false,
    })
    const source = new AudioSource(OPUS_RATE, OPUS_CHANNELS)
    publisher.source = source
    const track = LocalAudioTrack.createAudioTrack('microphone', source)
    publisher.track = track
    const options = new TrackPublishOptions()
    options.source = TrackSource.SOURCE_MICROPHONE
    await room.localParticipant.publishTrack(track, options)
  }

  async closePublisher (virtualId) {
    const publisher = this.publishers.get(virtualId)
    if (!publisher) return
    this.publishers.delete(virtualId)
    publisher.closed = true
    this.speakerQueues.delete(virtualId)
    try { await publisher.ready } catch {}
    if (publisher.source) await publisher.source.close().catch(() => {})
    if (publisher.track) await publisher.track.close().catch(() => {})
    if (publisher.room) await publisher.room.disconnect().catch(() => {})
    publisher.decoder.close()
  }

  async stop () {
    if (this.stopped) return
    this.stopped = true
    this.listener?.off()
    this.listener = null
    this.pendingWebTracks.clear()
    for (const state of [...this.webStreams.values()]) await this.stopWebTrack(state, true)
    for (const id of [...this.publishers.keys()]) await this.closePublisher(id)
    for (const queue of this.speakerQueues.values()) queue.packets.length = 0
    this.speakerQueues.clear()
    if (this.observer) {
      const room = this.observer
      this.observer = null
      await room.disconnect().catch(() => {})
    }
  }
}