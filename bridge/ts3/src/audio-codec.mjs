import OpusScript from 'opusscript'

export const OPUS_RATE = 48000
export const OPUS_CHANNELS = 1
export const OPUS_FRAME_MS = 20
export const OPUS_FRAME_SAMPLES = OPUS_RATE * OPUS_FRAME_MS / 1000
export const MAX_TS3_VOICE_FRAME = 484

export class OpusCodec {
  #encoder
  #decoder
  #closed = false

  constructor (bitrate = 32000) {
    this.#encoder = new OpusScript(OPUS_RATE, OPUS_CHANNELS, OpusScript.Application.VOIP)
    this.#decoder = new OpusScript(OPUS_RATE, OPUS_CHANNELS, OpusScript.Application.VOIP)
    this.#encoder.setBitrate(bitrate)
  }

  encodeFrame (pcm) {
    if (!(pcm instanceof Int16Array) || pcm.length !== OPUS_FRAME_SAMPLES) {
      throw new TypeError('expected 48kHz mono 20ms PCM (960 int16 samples)')
    }
    const input = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    const encoded = this.#encoder.encode(input, OPUS_FRAME_SAMPLES)
    if (!encoded?.length) throw new Error('Opus encode returned an empty frame')
    if (encoded.length > MAX_TS3_VOICE_FRAME) throw new Error('Opus frame exceeds TS3 voice frame limit')
    return Uint8Array.from(encoded)
  }

  decodePacket (packet) {
    const decoded = this.#decoder.decode(Buffer.from(packet))
    const pcm = new Int16Array(decoded.byteLength / 2)
    pcm.set(new Int16Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 2))
    return pcm
  }

  close () {
    if (this.#closed) return
    this.#closed = true
    this.#encoder.delete()
    this.#decoder.delete()
  }
}
