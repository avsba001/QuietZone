// Run the gate on the render thread so background tabs keep their release timing.
class VoiceGate extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.config = options.processorOptions
    this.port.onmessage = e => { this.config = e.data; this.hold = 0 }
    this.hold = this.frames = this.peak = 0
  }
  process([input], [output]) {
    const n = output[0].length
    let power = 0
    for (const channel of input) {
      let sum = 0
      for (const x of channel) sum += x * x
      power = Math.max(power, sum / n)
    }
    const db = 10 * Math.log10(power)
    const { vad, threshold } = this.config
    if (db >= threshold - (this.hold > 0 ? 5 : 0)) this.hold = sampleRate * .3
    else this.hold = Math.max(0, this.hold - n)
    const open = !vad || this.hold > 0
    if (open && input.length) output.forEach((ch,i) => ch.set(input[i] || input[0]))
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
