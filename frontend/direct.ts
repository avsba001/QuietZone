import type { Room } from 'livekit-client'

export const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)

import type {Profile} from './profile'
export type DirectDiagnostics={
  rttMs?:number
  jitterMs?:number
  lossPct?:number
  inKbps?:number
  localCandidate?:string
  remoteCandidate?:string
  protocol?:string
}
export function startDirect(room:Room, token:string, channel:number, mic:MediaStreamTrack, routes:Set<string>, setOutput:(p:HTMLMediaElement)=>Promise<void>,profile:Profile,dispose:(p:HTMLMediaElement)=>void,syncPlayback:(peer:string)=>void,pending:Set<string>,diagnostics?:Map<string,DirectDiagnostics>) {
  const ws = new WebSocket(location.origin.replace(/^http/,'ws')+'/api/direct')
  const edges = new Map<string,{close:()=>void; receive:(data:any)=>void}>()
  const links = new Map<string,{pc:RTCPeerConnection;peer:string;previousBytes?:number;previousAt?:number}>()
  let stopped=false
  function send(payload:object){if(ws.readyState===1)ws.send(JSON.stringify(payload))}
  ws.onopen=()=>send({token,channel})
  function create(edge:string,peer:string,offer:boolean,stun:string){
    const pc=new RTCPeerConnection({iceServers:stun?[{urls:stun}]:[]})
    links.set(edge,{pc,peer})
    let player:HTMLAudioElement|undefined,track:MediaStreamTrack|undefined,closed=false
    const emit=(data:object)=>send({edge,data})
    // Keep the SFU receiver attached across route changes. Pause forwarding per peer.
    const forward=(yes:boolean)=>{
      syncPlayback(peer)
      for(const participant of room.remoteParticipants.values()){
        if(participant.identity.split('-')[0]!==peer)continue
        participant.audioTrackPublications.forEach(p=>p.setEnabled(yes))
      }
    }
    const timeout=window.setTimeout(fail,12000)
    // A locally closed RTCPeerConnection may not dispatch a final state event.
    const health=window.setInterval(()=>{
      if(pc.signalingState==='closed'||pc.iceConnectionState==='failed'||track?.readyState==='ended')fail()
    },750)
    function close(){
      if(closed)return
      closed=true;pending.delete(peer);edges.delete(edge);links.delete(edge);clearTimeout(timeout);clearInterval(health);pc.close()
      if(![...links.values()].some(item=>item.peer===peer))diagnostics?.delete(peer)
      if(player){dispose(player);player.pause();player.srcObject=null;player.remove()}
      if(routes.delete(peer))forward(true)
    }
    function fail(){if(!closed){close();send({edge,close:true})}}
    async function check(){
      if(closed)return
      if(['failed','disconnected','closed'].includes(pc.connectionState)){fail();return}
      if(player||!track||track.muted||pc.connectionState!=='connected')return
      const audio=player=new Audio()
      audio.dataset.qzVoice='direct';audio.dataset.peer=peer
      audio.muted=true;audio.srcObject=new MediaStream([track]);document.body.append(audio)
      try{
        await setOutput(audio)
        if(closed)return
        await audio.play()
        if(closed)return
        clearTimeout(timeout)
        pending.delete(peer)
        routes.add(peer)
        forward(false);audio.muted=false
        if(diagnostics)void sampleDirectStats()
      }catch{fail()}
    }
    pc.onicecandidate=e=>{if(e.candidate&&!closed)emit({ice:e.candidate})}
    pc.oniceconnectionstatechange=()=>{if(['failed','disconnected','closed'].includes(pc.iceConnectionState))fail()}
    pc.onconnectionstatechange=check
    pc.ontrack=e=>{track=e.track;track.onunmute=check;track.onended=fail;track.onmute=()=>{if(player)fail()};void check()}
    let chain=Promise.resolve()
    const queued:RTCIceCandidateInit[]=[]
    function receive(data?:{ice?:RTCIceCandidateInit;sdp?:RTCSessionDescriptionInit}){
      chain=chain.then(async()=>{
        if(closed)return
        if(data?.ice){if(pc.remoteDescription)await pc.addIceCandidate(data.ice);else queued.push(data.ice);return}
        if(data?.sdp){
          await pc.setRemoteDescription(data.sdp)
          for(const ice of queued.splice(0))await pc.addIceCandidate(ice)
          if(data.sdp.type==='answer')return
        }
        const desc=pc.remoteDescription?await pc.createAnswer():await pc.createOffer()
        const opus=desc.sdp?.match(/^a=rtpmap:(\d+) opus\//mi)?.[1]
        if(opus&&desc.sdp){
          const fmt=new RegExp(`^a=fmtp:${opus} ([^\\r\\n]+)`,'m')
          desc.sdp=desc.sdp.replace(fmt,(_,params:string)=>{
            const rest=params.split(';').filter(v=>!/^\s*(stereo|sprop-stereo|usedtx|maxaveragebitrate)=/.test(v))
            return `a=fmtp:${opus} ${[...rest,`stereo=${+profile.stereo}`,`sprop-stereo=${+profile.stereo}`,`usedtx=${+profile.dtx}`,`maxaveragebitrate=${profile.kbps*1000}`].join(';')}`
          })
        }
        await pc.setLocalDescription(desc)
        if(!closed)emit({sdp:pc.localDescription})
      }).catch(fail)
    }
    edges.set(edge,{close,receive})
    let sender:RTCRtpSender
    try{sender=pc.addTrack(mic,new MediaStream([mic]))}catch{fail();return}
    pending.add(peer)
    const params=sender.getParameters()
    if(params.encodings.length){params.encodings[0].maxBitrate=profile.kbps*1000;void sender.setParameters(params).catch(fail)}
    if(offer)receive()
  }
  function summarize(stats:RTCStatsReport,link:{previousBytes?:number;previousAt?:number}):DirectDiagnostics|undefined{
    const byId=new Map<string,any>()
    let pair:any,fallback:any,inbound:any,remoteRtt:number|undefined
    stats.forEach((value:any,key:string)=>{
      byId.set(key,value)
      if(value.type==='candidate-pair'&&value.state==='succeeded'){
        if(value.nominated){if(!pair)pair=value}
        else if(!fallback)fallback=value
      }
      if(value.type==='inbound-rtp'&&(value.kind==='audio'||value.mediaType==='audio')&&!inbound)inbound=value
      if(value.type==='remote-inbound-rtp'&&(value.kind==='audio'||value.mediaType==='audio')&&typeof value.roundTripTime==='number'){
        remoteRtt=remoteRtt===undefined?value.roundTripTime:Math.min(remoteRtt,value.roundTripTime)
      }
    })
    const chosen=pair??fallback,diag:DirectDiagnostics={}
    if(chosen&&typeof chosen.currentRoundTripTime==='number')diag.rttMs=Math.round(chosen.currentRoundTripTime*1000)
    else if(remoteRtt!==undefined)diag.rttMs=Math.round(remoteRtt*1000)
    if(inbound){
      if(typeof inbound.jitter==='number')diag.jitterMs=Math.round(inbound.jitter*10000)/10
      const lost=Math.max(0,inbound.packetsLost??0),received=Math.max(0,inbound.packetsReceived??0)
      if(lost+received>0)diag.lossPct=Math.round(lost/(lost+received)*1000)/10
      if(typeof inbound.bytesReceived==='number'){
        const at=performance.now()
        if(link.previousBytes!==undefined&&link.previousAt!==undefined&&at>link.previousAt){
          const rate=(inbound.bytesReceived-link.previousBytes)*8/(at-link.previousAt)
          if(Number.isFinite(rate)&&rate>=0)diag.inKbps=Math.round(rate*10)/10
        }
        link.previousBytes=inbound.bytesReceived;link.previousAt=at
      }
    }
    const local=chosen?byId.get(chosen.localCandidateId):undefined,remote=chosen?byId.get(chosen.remoteCandidateId):undefined
    const types=new Set(['host','srflx','prflx','relay'])
    if(local&&types.has(local.candidateType))diag.localCandidate=local.candidateType
    if(remote&&types.has(remote.candidateType))diag.remoteCandidate=remote.candidateType
    const protocol=local?.protocol??remote?.protocol??chosen?.protocol
    if(protocol==='udp'||protocol==='tcp')diag.protocol=protocol
    return Object.keys(diag).length?diag:undefined
  }
  async function sampleDirectStats(){
    for(const item of links.values()){
      if(stopped||item.pc.connectionState!=='connected')continue
      try{
        const stats=await item.pc.getStats()
        if(stopped)return
        const diag=summarize(stats,item)
        if(diag)diagnostics?.set(item.peer,diag)
      }catch{}
    }
  }
  const statsTimer=diagnostics?window.setInterval(()=>{void sampleDirectStats()},2000):undefined
  ws.onmessage=e=>{
    if(stopped)return
    const m=JSON.parse(e.data)
    if(m.close)edges.get(m.edge)?.close()
    else if(m.peer){try{create(m.edge,m.peer,m.offer,m.stun)}catch{send({edge:m.edge,close:true})}}
    else edges.get(m.edge)?.receive(m.data)
  }
  function stop(){
    if(stopped)return
    stopped=true;if(statsTimer!==undefined)window.clearInterval(statsTimer);diagnostics?.clear();ws.close();for(const edge of edges.values())edge.close()
  }
  ws.onclose=stop
  return stop
}
