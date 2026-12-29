import test from 'node:test'
import assert from 'node:assert/strict'
import { OpusCodec, OPUS_FRAME_SAMPLES } from '../src/audio-codec.mjs'

function tone (frequency = 440, samples = OPUS_FRAME_SAMPLES) {
  const pcm = new Int16Array(samples)
  for (let i = 0; i < samples; i++) pcm[i] = Math.round(10000 * Math.sin(2 * Math.PI * frequency * i / 48000))
  return pcm
}

test('Opus 48k mono 20ms encode produces a TS3-sized voice frame that decodes with energy', () => {
  const codec = new OpusCodec()
  try {
    const encoded = codec.encodeFrame(tone())
    assert.ok(encoded instanceof Uint8Array)
    assert.ok(encoded.length > 0 && encoded.length <= 484, 'frame length ' + encoded.length)
    const decoded = codec.decodePacket(encoded)
    assert.equal(decoded.length, OPUS_FRAME_SAMPLES)
    let energy = 0
    for (const sample of decoded) energy += sample * sample
    assert.ok(energy / decoded.length > 100000, 'decoded tone has nontrivial energy')
  } finally {
    codec.close()
  }
})

test('OpusCodec rejects frames that are not 48k/20ms mono PCM', () => {
  const codec = new OpusCodec()
  try {
    assert.throws(() => codec.encodeFrame(new Int16Array(480)), /960/)
  } finally {
    codec.close()
  }
})
