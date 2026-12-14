// Run the gate on the render thread so background tabs keep their release timing.
class VoiceGate extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.config = options.processorOptions
    this.gain = (this.config.micVolume ?? 100) / 100
    this.port.onmessage = e => { this.config = e.data; this.hold = 0 }
    this.hold = this.frames = this.peak = 0
  }
  process([input], [output]) {
    const n = output[0].length
    const { vad, threshold, micVolume = 100 } = this.config
    const target = micVolume / 100
    // Smooth level changes over one render block. Zero silences immediately.
    const step = (target - this.gain) / n
    let power = 0
    if (target && input.length) {
      for (let i = 0; i < output.length; i++) {
        const src = input[i] || input[0], dst = output[i]
        let sum = 0
        for (let j = 0; j < n; j++) {
          const x = Math.max(-1, Math.min(1, src[j] * (this.gain + step * (j + 1))))
          dst[j] = x
          sum += x * x
        }
        power = Math.max(power, sum / n)
      }
    }
    this.gain = target
    const db = 10 * Math.log10(power)
    if (db >= threshold - (this.hold > 0 ? 5 : 0)) this.hold = sampleRate * .3
    else this.hold = Math.max(0, this.hold - n)
    const open = target > 0 && (!vad || this.hold > 0)
    if (!open) for (const channel of output) channel.fill(0)
    this.peak = Math.max(this.peak, power)
    this.frames += n
    if (this.frames >= sampleRate / 30) {
      this.port.postMessage({ db: Math.round(10 * Math.log10(Math.max(1e-8,this.peak))), open })
      this.frames = this.peak = 0
    }
    return true
  }
}
registerProcessor('voice-gate', VoiceGate)
