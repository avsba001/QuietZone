export type LinkDiagnostics={
  rttMs?:number
  jitterMs?:number
  lossPct?:number
  inKbps?:number
  localCandidate?:string
  remoteCandidate?:string
  protocol?:string
}
export type RateState={previousBytes?:number;previousAt?:number}
export type P2PFailure={
  state:'failed'|'skipped'
  reason:string
  elapsedMs?:number
  iceState?:string
  connectionState?:string
  gatheringState?:string
  signalingState?:string
  localCandidates?:string[]
  remoteCandidates?:number
  iceErrorCode?:number
  iceErrorCount?:number
  pairLocal?:string
  pairRemote?:string
  pairState?:string
  pairCount?:number
}

const candidateTypes=new Set(['host','srflx','prflx','relay'])

// Transport-level facts shared by one peer connection (RTT, selected pair).
export function transportDiagnostics(stats:RTCStatsReport|undefined):LinkDiagnostics{
  const diag:LinkDiagnostics={}
  if(!stats)return diag
  const byId=new Map<string,any>()
  let pair:any,fallback:any,remoteRtt:number|undefined
  stats.forEach((value:any,key:string)=>{
    byId.set(key,value)
    if(value.type==='candidate-pair'&&value.state==='succeeded'){
      if(value.nominated){if(!pair)pair=value}
      else if(!fallback)fallback=value
    }
    if(value.type==='remote-inbound-rtp'&&(value.kind==='audio'||value.mediaType==='audio')&&typeof value.roundTripTime==='number'){
      remoteRtt=remoteRtt===undefined?value.roundTripTime:Math.min(remoteRtt,value.roundTripTime)
    }
  })
  const chosen=pair??fallback
  if(chosen&&typeof chosen.currentRoundTripTime==='number')diag.rttMs=Math.round(chosen.currentRoundTripTime*1000)
  else if(remoteRtt!==undefined)diag.rttMs=Math.round(remoteRtt*1000)
  const local=chosen?byId.get(chosen.localCandidateId):undefined,remote=chosen?byId.get(chosen.remoteCandidateId):undefined
  if(local&&candidateTypes.has(local.candidateType))diag.localCandidate=local.candidateType
  if(remote&&candidateTypes.has(remote.candidateType))diag.remoteCandidate=remote.candidateType
  const protocol=local?.protocol??remote?.protocol??chosen?.protocol
  if(protocol==='udp'||protocol==='tcp')diag.protocol=protocol
  return diag
}

// Inbound audio facts for one received stream (jitter, loss and receive bitrate).
// The rate state is kept per stream so consecutive samples yield a bitrate.
export function inboundDiagnostics(stats:RTCStatsReport|undefined,rate:RateState):LinkDiagnostics{
  const diag:LinkDiagnostics={}
  if(!stats)return diag
  let inbound:any
  stats.forEach((value:any)=>{
    if(value.type==='inbound-rtp'&&(value.kind==='audio'||value.mediaType==='audio')&&!inbound)inbound=value
  })
  if(!inbound)return diag
  if(typeof inbound.jitter==='number')diag.jitterMs=Math.round(inbound.jitter*10000)/10
  const lost=Math.max(0,inbound.packetsLost??0),received=Math.max(0,inbound.packetsReceived??0)
  if(lost+received>0)diag.lossPct=Math.round(lost/(lost+received)*1000)/10
  if(typeof inbound.bytesReceived==='number'){
    const at=performance.now()
    if(rate.previousBytes!==undefined&&rate.previousAt!==undefined&&at>rate.previousAt){
      const kbps=(inbound.bytesReceived-rate.previousBytes)*8/(at-rate.previousAt)
      if(Number.isFinite(kbps)&&kbps>=0)diag.inKbps=Math.round(kbps*10)/10
    }
    rate.previousBytes=inbound.bytesReceived;rate.previousAt=at
  }
  return diag
}

export function summarizeLinkStats(stats:RTCStatsReport,rate:RateState):LinkDiagnostics|undefined{
  const diag={...transportDiagnostics(stats),...inboundDiagnostics(stats,rate)}
  return Object.keys(diag).length?diag:undefined
}
