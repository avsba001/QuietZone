export type RosterMember = { id: string; name: string; channel: number }

function speechSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
}

// Call from a user gesture so browsers allow later speech.
export function preloadSpeech() {
  if (!speechSupported()) return
  try {
    speechSynthesis.getVoices()
    speechSynthesis.resume()
  } catch {}
}

export function speakChinese(text: string) {
  if (!speechSupported() || !text) return
  try {
    const synth = speechSynthesis
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'zh-CN'
    const voices = synth.getVoices()
    utterance.voice = voices.find(v => v.lang === 'zh-CN') ?? voices.find(v => /^zh/i.test(v.lang)) ?? null
    synth.cancel()
    synth.speak(utterance)
  } catch {}
}

function cleanName(name: string) {
  return name
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, '')
    .trim()
    .slice(0, 24)
}

export function announcement(name: string, entered: boolean) {
  const who = cleanName(name)
  return who ? `${who} ${entered ? '进入频道' : '离开频道'}` : ''
}

// Announces only changes inside the listener's current channel.
export class VoiceAnnouncements {
  private roster = new Map<string, { name: string; channel: number }>()
  private self = ''
  private channel = 0
  private ready = false

  constructor(public enabled: boolean) {}

  reset() {
    this.ready = false
    this.self = ''
    this.channel = 0
    this.roster.clear()
  }

  update(members: RosterMember[], self: string, channel: number | undefined) {
    if (!self || !channel) {
      this.reset()
      return
    }
    const next = new Map(members.map(m => [m.id, { name: m.name, channel: m.channel }]))
    if (!this.ready || self !== this.self || channel !== this.channel) {
      this.ready = true
      this.self = self
      this.channel = channel
      this.roster = next
      return
    }
    if (this.enabled) {
      for (const member of members) {
        if (member.id === self) continue
        const before = this.roster.get(member.id)
        const wasInside = before?.channel === channel
        const isInside = member.channel === channel
        if (isInside && !wasInside) speakChinese(announcement(member.name, true))
        else if (!isInside && wasInside) speakChinese(announcement(member.name, false))
      }
      for (const [id, before] of this.roster) {
        if (id === self || next.has(id) || before.channel !== channel) continue
        speakChinese(announcement(before.name, false))
      }
    }
    this.roster = next
  }
}
