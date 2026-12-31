import type { Room } from 'livekit-client'

export const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)

import type {Profile} from './profile'
import { summarizeLinkStats, type LinkDiagnostics, type P2PFailure } from './link-stats'
export type DirectDiagnostics=LinkDiagnostics
const candidateTypes=new Set(['host','srflx','prflx','relay'])
export function startDirect(room:Room, token:string, channel:number, mic:MediaStreamTrack, routes:Set<string>, setOutput:(p:HTMLMediaElement)=>Promise<void>,profile:Profile,dispose:(p:HTMLMediaElement)=>void,syncPlayback:(peer:string)=>void,pending:Set<string>,diagnostics?:Map<string,DirectDiagnostics>,failures?:Map<string,P2PFailure>) {
  const ws = new WebSocket(location.origin.replace(/^http/,'ws')+'/api/direct')
  const edges = new Map<string,{close:()=>void; receive:(data:any)=>void; remoteClose:()=>void}>()
  const links = new Map<string,{pc:RTCPeerConnection;peer:string;previousBytes?:number;previousAt?:number}>()
  let stopped=false
  function send(payload:object){if(ws.readyState===1)ws.send(JSON.stringify(payload))}
  ws.onopen=()=>send({token,channel})
  function create(edge:string,peer:string,offer:boolean,stun:string){
    const pc=new RTCPeerConnection({iceServers:stun?[{urls:stun}]:[]})
    links.set(edge,{pc,peer})
    let player:HTMLAudioElement|undefined,track:MediaStreamTrack|undefined,closed=false
    const startedAt=performance.now()
    const localCandidates=new Set<string>()
    let remoteCandidates=0,iceErrorCode:number|undefined,iceErrorCount=0,failing=false
    failures?.delete(peer)
    const emit=(data:object)=>send({edge,data})
    // Keep the SFU receiver attached across route changes. Pause forwarding per peer.
    const forward=(yes:boolean)=>{
      syncPlayback(peer)
      for(const participant of room.remoteParticipants.values()){
        if(participant.identity.split('-')[0]!==peer)continue
        participant.audioTrackPublications.forEach(p=>p.setEnabled(yes))
      }
    }
    const timeout=window.setTimeout(()=>fail('timeout'),12000)
    // A locally closed RTCPeerConnection may not dispatch a final state event.
    const health=window.setInterval(()=>{
      if(closed||failing)return
      if(track?.readyState==='ended')fail('track-ended')
      else if(pc.iceConnectionState==='failed')fail('ice-failed')
      else if(pc.signalingState==='closed')fail('closed')
    },750)
    function cleanup(notifyPeer:boolean){
      if(closed)return
      closed=true;pending.delete(peer);edges.delete(edge);links.delete(edge);clearTimeout(timeout);clearInterval(health);pc.close()
      if(![...links.values()].some(item=>item.peer===peer))diagnostics?.delete(peer)
      if(player){dispose(player);player.pause();player.srcObject=null;player.remove();player=undefined}
      if(routes.delete(peer))forward(true)
      if(notifyPeer)send({edge,close:true})
    }
    function close(){cleanup(false)}
    function snapshotFailure(reason:string):P2PFailure{
      const snapshot:P2PFailure={state:'failed',reason,elapsedMs:Math.round(performance.now()-startedAt),iceState:pc.iceConnectionState,connectionState:pc.connectionState,gatheringState:pc.iceGatheringState,signalingState:pc.signalingState,localCandidates:[...localCandidates],remoteCandidates}
      if(iceErrorCode!==undefined){snapshot.iceErrorCode=iceErrorCode;snapshot.iceErrorCount=iceErrorCount}
      return snapshot
    }
    function applyFailureStats(snapshot:P2PFailure,stats:RTCStatsReport){
      const byId=new Map<string,any>()
      let pair:any,count=0
      const rank=(state:string)=>state==='failed'?0:state==='in-progress'?1:state==='waiting'?2:state==='frozen'?3:state==='succeeded'?4:5
      stats.forEach((value:any,key:string)=>{
        byId.set(key,value)
        if(value.type!=='candidate-pair')return
        count++
        if(!pair||rank(value.state)<rank(pair.state))pair=value
      })
      if(count)snapshot.pairCount=count
      if(!pair)return
      if(typeof pair.state==='string')snapshot.pairState=pair.state
      const local=byId.get(pair.localCandidateId),remote=byId.get(pair.remoteCandidateId)
      if(local&&candidateTypes.has(local.candidateType))snapshot.pairLocal=local.candidateType
      if(remote&&candidateTypes.has(remote.candidateType))snapshot.pairRemote=remote.candidateType
    }
    function fail(reason='unknown'){
      if(closed||failing)return
      failing=true
      const snapshot=snapshotFailure(reason)
      let finished=false
      const finish=()=>{
        if(finished||closed)return
        finished=true;window.clearTimeout(waiter);cleanup(true);failures?.set(peer,snapshot)
      }
      const waiter=window.setTimeout(finish,500)
      Promise.resolve().then(()=>pc.getStats()).then(stats=>applyFailureStats(snapshot,stats)).catch(()=>{}).finally(finish)
    }
    async function check(){
      if(closed)return
      if(['failed','disconnected','closed'].includes(pc.connectionState)){fail(pc.connectionState==='failed'?'connection-failed':pc.connectionState==='disconnected'?'connection-disconnected':'closed');return}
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
        failures?.delete(peer)
        forward(false);audio.muted=false
        if(diagnostics)void sampleDirectStats()
      }catch{fail('player-failed')}
    }
    pc.onicecandidate=e=>{if(!e.candidate)return;const type=e.candidate.type;if(type&&candidateTypes.has(type))localCandidates.add(type);if(!closed)emit({ice:e.candidate})}
    pc.onicecandidateerror=e=>{const error=e as Event&{errorCode?:number};if(typeof error.errorCode==='number'){iceErrorCount++;if(iceErrorCode===undefined)iceErrorCode=error.errorCode}}
    pc.oniceconnectionstatechange=()=>{if(closed||failing)return;if(pc.iceConnectionState==='failed')fail('ice-failed');else if(pc.iceConnectionState==='disconnected')fail('ice-disconnected');else if(pc.iceConnectionState==='closed')fail('closed')}
    pc.onconnectionstatechange=check
    pc.ontrack=e=>{track=e.track;track.onunmute=check;track.onended=()=>fail('track-ended');track.onmute=()=>{if(player)fail('track-muted')};void check()}
    let chain=Promise.resolve()
    const queued:RTCIceCandidateInit[]=[]
    function receive(data?:{ice?:RTCIceCandidateInit;sdp?:RTCSessionDescriptionInit}){
      chain=chain.then(async()=>{
        if(closed)return
        if(data?.ice){remoteCandidates++;if(pc.remoteDescription)await pc.addIceCandidate(data.ice);else queued.push(data.ice);return}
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
      }).catch(()=>fail('signaling-failed'))
    }
    edges.set(edge,{close,receive,remoteClose:()=>fail('remote-closed')})
    let sender:RTCRtpSender
    try{sender=pc.addTrack(mic,new MediaStream([mic]))}catch{fail('sender-failed');return}
    pending.add(peer)
    const params=sender.getParameters()
    if(params.encodings.length){params.encodings[0].maxBitrate=profile.kbps*1000;void sender.setParameters(params).catch(()=>fail('sender-failed'))}
    if(offer)receive()
  }
  async function sampleDirectStats(){
    for(const item of links.values()){
      if(stopped||item.pc.connectionState!=='connected')continue
      try{
        const stats=await item.pc.getStats()
        if(stopped)return
        const diag=summarizeLinkStats(stats,item)
        if(diag)diagnostics?.set(item.peer,diag)
      }catch{}
    }
  }
  const statsTimer=diagnostics?window.setInterval(()=>{void sampleDirectStats()},2000):undefined
  ws.onmessage=e=>{
    if(stopped)return
    const m=JSON.parse(e.data)
    if(m.close)edges.get(m.edge)?.remoteClose()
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
