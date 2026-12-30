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
    this.started = false
    this.stopped = false
    this.observers = new Map()
    this.listeners = new Map()
    this.ownClientIDs = new Set()
    this.webStreams = new Map()
    this.pendingWebTracks = new Map()
    this.publishers = new Map()
    this.speakerQueues = new Map()
    this.virtualByID = new Map()
    // LiveKit restarts drop both observer and publisher rooms. Retry with backoff
    // so a short outage recovers without hammering the signaling server forever.
    this.observerRetryAt = 0
    this.observerRetryCount = 0
    this.publisherRetryAt = 0
    this.publisherRetryCount = 0
  }

  activeChannels () {
    const channels = this.presence.activeChannels?.length ? this.presence.activeChannels : [this.presence.channelId]
    return [...new Set(channels)].sort((a, b) => a - b)
  }

  roomName (qzChannel) {
    return 'quietzone-' + qzChannel
  }

  token (identity, name, canPublish, canSubscribe, qzChannel) {
    return signLiveKitToken({
      apiKey: this.apiKey,
      apiSecret: this.apiSecret,
      room: this.roomName(qzChannel),
      identity,
      name,
      canPublish,
      canSubscribe,
    })
  }

  async start () {
    if (this.started) return
    this.started = true
    await this.syncObservers()
  }

  dropChannelTracks (qzChannel) {
    for (const [track, pending] of [...this.pendingWebTracks]) {
      if (pending.qzChannel === qzChannel) this.pendingWebTracks.delete(track)
    }
    for (const state of [...this.webStreams.values()]) {
      if (state.qzChannel === qzChannel) void this.stopWebTrack(state, true)
    }
  }

  async connectObserver (qzChannel) {
    const room = new Room()
    const observer = { qzChannel, room, identity: 'bridge-' + qzChannel + '-' + randomUUID().slice(0, 8) }
    this.observers.set(qzChannel, observer)
    room.on(RoomEvent.Disconnected, () => {
      if (this.observers.get(qzChannel) !== observer) return
      this.observers.delete(qzChannel)
      this.dropChannelTracks(qzChannel)
    })
    room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
      if (this.stopped || this.observers.get(qzChannel) !== observer || track.kind !== TrackKind.KIND_AUDIO) return
      this.startWebTrack(track, participant.identity.split('-')[0], qzChannel)
    })
    room.on(RoomEvent.TrackUnsubscribed, track => {
      this.pendingWebTracks.delete(track)
      const state = this.webStreams.get(track)
      if (state) void this.stopWebTrack(state, true)
    })
    try {
      await room.connect(this.livekitUrl, this.token(observer.identity, 'QuietZone TS3 Bridge', false, true, qzChannel), {
        autoSubscribe: true,
        dynacast: false,
      })
    } catch (error) {
      if (this.observers.get(qzChannel) === observer) this.observers.delete(qzChannel)
      await room.disconnect().catch(() => {})
      throw error
    }
  }

  async syncObservers () {
    if (this.stopped || !this.started) return
    const active = new Set(this.activeChannels())
    for (const qzChannel of active) {
      if (this.observers.has(qzChannel)) continue
      if (Date.now() < this.observerRetryAt) continue
      try {
        await this.connectObserver(qzChannel)
        this.observerRetryCount = 0
        this.observerRetryAt = 0
      } catch (error) {
        const delay = Math.min(1_000 * (2 ** this.observerRetryCount), 15_000)
        this.observerRetryCount++
        this.observerRetryAt = Date.now() + delay
        throw error
      }
    }
    for (const [qzChannel, observer] of [...this.observers]) {
      if (active.has(qzChannel)) continue
      this.observers.delete(qzChannel)
      await observer.room.disconnect().catch(() => {})
    }
  }

  startWebTrack (track, memberId, qzChannel) {
    if (this.stopped || this.webStreams.has(track)) return
    const handle = this.presence.clients.get(memberId)
    if (!handle || handle.channel !== qzChannel || !this.activeChannels().includes(qzChannel)) {
      this.pendingWebTracks.set(track, { memberId, qzChannel })
      return
    }
    const stream = new AudioStream(track, {
      sampleRate: OPUS_RATE,
      numChannels: OPUS_CHANNELS,
      frameSizeMs: OPUS_FRAME_MS,
    })
    const state = { track, memberId, qzChannel, reader: stream.getReader(), codec: new OpusCodec(), closed: false, task: null }
    this.webStreams.set(track, state)
    state.task = this.pumpWebTrack(state)
  }

  async pumpWebTrack (state) {
    try {
      while (!state.closed && !this.stopped) {
        const { value: frame, done } = await state.reader.read()
        if (done || state.closed) break
        const handle = this.presence.clients.get(state.memberId)
        if (!handle || handle.channel !== state.qzChannel) continue
        try {
          const packet = state.codec.encodeFrame(frame.data)
          handle.client.sendVoice(packet, Codec.OpusVoice)
          state.sendFailed = false
        } catch (error) {
          // The TS3 client reconnects in place after a server restart. Keep the
          // LiveKit subscription and consume frames, dropping only the outage
          // frames; otherwise the existing track never re-subscribes and
          // web→TS3 audio stays dead until the page reloads.
          if (!this.stopped && !state.closed && !state.sendFailed) {
            state.sendFailed = true
            this.log.error?.('TS3 web→TS3 audio error:', error?.message || error)
          }
        }
      }
    } catch (error) {
      if (!state.closed && !this.stopped) this.log.error?.('TS3 web→TS3 audio error:', error?.message || error)
    } finally {
      if (this.webStreams.get(state.track) === state) this.webStreams.delete(state.track)
      state.codec.close()
      if (!state.closed) {
        try {
          const handle = this.presence.clients.get(state.memberId)
          if (handle && handle.channel === state.qzChannel) handle.client.sendVoice(silence(), Codec.OpusVoice)
        } catch {}
      }
    }
  }

  async stopWebTrack (state, sendEnd) {
    if (state.closed) return
    state.closed = true
    await state.reader.cancel().catch(() => {})
    await state.task?.catch(() => {})
    if (sendEnd) {
      try {
        const handle = this.presence.clients.get(state.memberId)
        if (handle && handle.channel === state.qzChannel) handle.client.sendVoice(silence(), Codec.OpusVoice)
      } catch {}
    }
  }

  async sync () {
    if (this.stopped || !this.started) return
    await this.syncObservers()
    const active = new Set(this.activeChannels())
    for (const [track, pending] of [...this.pendingWebTracks]) {
      if (!active.has(pending.qzChannel)) {
        this.pendingWebTracks.delete(track)
        continue
      }
      const handle = this.presence.clients.get(pending.memberId)
      if (!handle || handle.channel !== pending.qzChannel) continue
      this.pendingWebTracks.delete(track)
      this.startWebTrack(track, pending.memberId, pending.qzChannel)
    }
    for (const state of [...this.webStreams.values()]) {
      const handle = this.presence.clients.get(state.memberId)
      if (!active.has(state.qzChannel) || !handle || handle.channel !== state.qzChannel) void this.stopWebTrack(state, true)
    }

    const handles = [...this.presence.clients.values()]
    this.ownClientIDs = new Set(handles.map(handle => handle.clientID))
    const desiredLeaders = new Map()
    for (const handle of handles) {
      if (!active.has(handle.channel)) continue
      const current = desiredLeaders.get(handle.channel)
      if (!current || String(handle.memberId).localeCompare(String(current.memberId)) < 0) desiredLeaders.set(handle.channel, handle)
    }
    for (const [qzChannel, listener] of [...this.listeners]) {
      if (desiredLeaders.get(qzChannel) !== listener.handle) {
        listener.off()
        this.listeners.delete(qzChannel)
      }
    }
    for (const [qzChannel, handle] of desiredLeaders) {
      if (this.listeners.has(qzChannel)) continue
      const off = handle.client.on('voiceData', event => this.onTs3Voice(event, qzChannel))
      this.listeners.set(qzChannel, { handle, off })
    }

    this.virtualByID = new Map(this.presence.virtualMembers.map(member => [member.id, member]))
    const wanted = new Set(this.virtualByID.keys())
    for (const [id, publisher] of [...this.publishers]) {
      const virtual = this.virtualByID.get(id)
      if (!wanted.has(id) || !virtual || publisher.channel !== virtual.channel) await this.closePublisher(id)
    }
    for (const id of [...this.speakerQueues.keys()]) {
      const virtual = this.virtualByID.get(id)
      if (!wanted.has(id) || !virtual || this.speakerQueues.get(id).channel !== virtual.channel) this.speakerQueues.delete(id)
    }
  }

  onTs3Voice (event, qzChannel) {
    if (this.stopped || event.whisper) return
    if (event.codec !== Codec.OpusVoice && event.codec !== Codec.OpusMusic) return
    if (!event.data?.length) return
    if (this.ownClientIDs.has(event.clientID)) return
    const virtualId = this.presence.nativeByClientID.get(event.clientID)
    if (!virtualId) return
    const virtual = this.virtualByID.get(virtualId)
    if (!virtual || virtual.channel !== qzChannel) return
    let queue = this.speakerQueues.get(virtualId)
    if (queue && queue.channel !== qzChannel) {
      queue.packets.length = 0
      queue.channel = qzChannel
    }
    if (!queue) {
      queue = { packets: [], pumping: false, channel: qzChannel }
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
        if (!publisher || publisher.channel !== queue.channel) {
          queue.packets.length = 0
          break
        }
        const pcm = publisher.decoder.decodePacket(packet)
        await publisher.source.captureFrame(new AudioFrame(pcm, OPUS_RATE, OPUS_CHANNELS, pcm.length))
      }
    } catch (error) {
      queue.packets.length = 0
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
    let publisher = this.publishers.get(virtualId)
    const virtual = this.virtualByID.get(virtualId) || this.presence.virtualMembers.find(member => member.id === virtualId)
    if (!virtual) return null
    if (publisher && publisher.channel !== virtual.channel) {
      await this.closePublisher(virtualId)
      publisher = undefined
    }
    if (!publisher) {
      if (Date.now() < this.publisherRetryAt) return null
      publisher = { virtualId, channel: virtual.channel, closed: false, decoder: new OpusCodec(), source: null, track: null, room: null }
      publisher.ready = this.connectPublisher(publisher, virtual)
      this.publishers.set(virtualId, publisher)
    }
    try {
      await publisher.ready
      this.publisherRetryCount = 0
      this.publisherRetryAt = 0
      return publisher
    } catch (error) {
      if (this.publishers.get(virtualId) === publisher) this.publishers.delete(virtualId)
      publisher.decoder.close()
      if (!this.stopped) {
        const delay = Math.min(1_000 * (2 ** this.publisherRetryCount), 15_000)
        this.publisherRetryCount++
        this.publisherRetryAt = Date.now() + delay
        this.log.error?.('TS3 LiveKit publisher connect failed:', error?.message || error)
      }
      return null
    }
  }

  async connectPublisher (publisher, virtual) {
    const room = new Room()
    publisher.room = room
    try {
      await room.connect(this.livekitUrl, this.token(virtual.id + '-0', virtual.name, true, false, virtual.channel), {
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
    } catch (error) {
      await room.disconnect().catch(() => {})
      throw error
    }
    room.on(RoomEvent.Disconnected, () => {
      if (this.publishers.get(virtual.id) !== publisher) return
      this.publishers.delete(virtual.id)
      this.speakerQueues.delete(virtual.id)
      void this.disposePublisher(publisher)
    })
  }

  async closePublisher (virtualId) {
    const publisher = this.publishers.get(virtualId)
    if (!publisher) return
    this.publishers.delete(virtualId)
    this.speakerQueues.delete(virtualId)
    await this.disposePublisher(publisher)
  }

  async disposePublisher (publisher) {
    if (publisher.closed) return
    publisher.closed = true
    try { await publisher.ready } catch {}
    if (publisher.source) await publisher.source.close().catch(() => {})
    if (publisher.track) await publisher.track.close().catch(() => {})
    if (publisher.room) await publisher.room.disconnect().catch(() => {})
    publisher.decoder.close()
  }

  async stop () {
    if (this.stopped) return
    this.stopped = true
    for (const listener of this.listeners.values()) listener.off()
    this.listeners.clear()
    this.pendingWebTracks.clear()
    for (const state of [...this.webStreams.values()]) await this.stopWebTrack(state, true)
    for (const id of [...this.publishers.keys()]) await this.closePublisher(id)
    for (const queue of this.speakerQueues.values()) queue.packets.length = 0
    this.speakerQueues.clear()
    for (const observer of [...this.observers.values()]) await observer.room.disconnect().catch(() => {})
    this.observers.clear()
  }
}
