import type { Room } from 'livekit-client'
import { inboundDiagnostics, transportDiagnostics, type LinkDiagnostics, type RateState } from './link-stats'

// SFU diagnostics are per receiving client and per direction:
// - RTT/candidate path come from that client's subscriber connection to the SFU;
// - jitter/loss/receive bitrate come from the remote audio track for the peer.
// They describe the two client-to-SFU legs, not an end-to-end A<->B path.
export async function sampleSfuDiagnostics(room: Room, previous: Map<string, RateState>, output: Map<string, LinkDiagnostics>): Promise<void> {
  const active = new Set<string>()
  let transport: LinkDiagnostics = {}
  try {
    const manager = (room as unknown as {
      engine?: {
        pcManager?: {
          subscriber?: { getStats?: () => Promise<RTCStatsReport> }
          publisher?: { getStats?: () => Promise<RTCStatsReport> }
        }
      }
    }).engine?.pcManager
    const connection = manager?.subscriber ?? manager?.publisher
    const stats = await connection?.getStats?.()
    if (stats) transport = transportDiagnostics(stats)
  } catch {}
  for (const participant of room.remoteParticipants.values()) {
    const peer = participant.identity.split('-')[0]
    if (!peer) continue
    active.add(peer)
    let audio: { sid?: string; getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined
    for (const publication of participant.audioTrackPublications.values()) {
      const track = publication.track as unknown as { sid?: string; getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined
      if (track?.getRTCStatsReport) { audio = track; break }
    }
    if (!audio?.getRTCStatsReport) continue
    let stats: RTCStatsReport | undefined
    try { stats = await audio.getRTCStatsReport() } catch { continue }
    if (!stats) continue
    const key = peer + ':' + (audio.sid || 'audio')
    let state = previous.get(key)
    if (!state) { state = {}; previous.set(key, state) }
    const diag = { ...transport, ...inboundDiagnostics(stats, state) }
    if (Object.keys(diag).length) output.set(peer, diag)
  }
  for (const peer of [...output.keys()]) if (!active.has(peer)) output.delete(peer)
  for (const key of [...previous.keys()]) if (!active.has(key.split(':')[0])) previous.delete(key)
}
