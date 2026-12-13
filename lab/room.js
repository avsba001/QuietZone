const $=id=>document.getElementById(id),state=t=>$('state').textContent=t
const mobile=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
const response=await fetch('/lab/room-config.json')
if(!response.ok)throw Error('无法读取房间配置')
const config=await response.json()
const preview=config.preview
if(mobile||preview){$('direct').checked=false;$('direct').disabled=true}
$('join').disabled=false
$('pin-label').textContent=config.guestPinRequired?'房间或管理员口令':'管理员口令（访客留空）'
state(preview?'本机预览 · 不连接语音':'等待加入')
let socket,room,me,admin,stun,mic,ready=false,ended=false,roster=[]
const users=new Map(),send=m=>{if(socket?.readyState===1)socket.send(JSON.stringify(m))}
function finish(msg){
 if(ended)return
 ended=true;ready=false;state(msg);socket?.close();mic?.stop();room?.disconnect()
 for(const u of users.values()){closePeer(u);u.audio.srcObject=null}
 $('join').textContent='重新进入';$('join').disabled=false
 for(const k of ['play','leave','mute','direct'])$(k).disabled=true
 $('members').replaceChildren()
 $('count').textContent='0 / 10'
}
function warn(reason){
 finish(reason)
 alert(reason+'。请检查网络、服务器和浏览器权限。若使用 WebRTC Protect，请检查是否限制本站 WebRTC，必要时临时关闭后重试。')
}
function render(){
 $('count').textContent=roster.length+' / 10'
 $('members').replaceChildren()
 for(const x of roster){
  const u=users.get(x.id),el=document.createElement('article')
  const route=x.id===me?'本机':u?.using?'P2P':u?.audio.srcObject?'SFU':preview?'未连接语音':'等待音轨'
  el.textContent=x.name+' · '+route+(x.mobile?' · 移动端':'')+(x.block?' · 禁止直连':'')+(u?.pc&&!u.using?' · ICE '+u.pc.iceConnectionState+' / '+u.count+' 候选':'')+(u?.failed?' · 直连失败':'')
  if(admin&&!x.mobile){
   const btn=document.createElement('button');btn.textContent=x.block?'允许直连':'禁止直连'
   btn.onclick=()=>send({to:x.id,block:!x.block});el.append(btn)
  }
  $('members').append(el)
 }
}
function play(u,track){
 if(track&&track.readyState==='live'){
  u.audio.srcObject=new MediaStream([track])
  u.audio.play().catch(e=>{if(e.name!=='AbortError')state('浏览器暂停了播放，请点「恢复播放」')})
 }
 render()
}
function subscribe(u,yes){
 const p=room.remoteParticipants.get(u.id)
 p?.audioTrackPublications.forEach(pub=>{
  pub.setSubscribed(yes)
  if(yes&&pub.track)play(u,pub.track.mediaStreamTrack)
 })
}
function closePeer(u){
 const pc=u.pc;u.pc=null;u.using=false;clearTimeout(u.timer);clearTimeout(u.loss)
 pc?.close()
 if(ready){u.audio.srcObject=null;subscribe(u,true);render()}
}
function startPeer(u){
 const pc=u.pc=new RTCPeerConnection({iceServers:stun?[{urls:stun}]:[]})
 u.count=0;u.failed=false
 const emit=sdp=>{if(u.pc===pc)send({to:u.id,session:u.session,sdp})}
 pc.addTrack(mic,new MediaStream([mic]))
 pc.onicecandidate=e=>{if(u.pc===pc&&e.candidate){u.count++;render();emit({ice:e.candidate})}}
 function check(){
  if(u.pc!==pc)return
  if(pc.connectionState==='failed')return closePeer(u)
  if(pc.connectionState==='disconnected'){
   clearTimeout(u.loss);u.loss=setTimeout(()=>{if(u.pc===pc)closePeer(u)},2500)
  }else clearTimeout(u.loss)
  if(pc.connectionState==='connected'&&u.track&&!u.track.muted&&!u.using){
   clearTimeout(u.timer);u.using=true;play(u,u.track);subscribe(u,false)
  }
 }
 pc.onconnectionstatechange=check
 u.track=null
 pc.ontrack=e=>{if(u.pc===pc){u.track=e.track;e.track.onunmute=check;check()}}
 u.timer=setTimeout(()=>{if(u.pc===pc&&!u.using){u.failed=true;closePeer(u)}},12000)
 const queue=[]
 u.serial=Promise.resolve()
 u.receive=msg=>{
  u.serial=u.serial.then(async()=>{
   if(u.pc!==pc)return
   if(msg?.ice){
    if(!pc.remoteDescription)queue.push(msg.ice);else await pc.addIceCandidate(msg.ice)
    return
   }
   if(msg){
    await pc.setRemoteDescription(msg)
    for(const c of queue.splice(0))await pc.addIceCandidate(c)
    if(msg.type==='answer')return
   }
   await pc.setLocalDescription();emit(pc.localDescription)
  }).catch(()=>{if(u.pc===pc)closePeer(u)})
 }
 if(me<u.id)u.receive(null)
}
function reconcile(){
 for(const [id,u] of users)if(!roster.some(x=>x.id===id)){users.delete(id);closePeer(u);u.audio.srcObject=null}
 for(const x of roster){
  if(x.id===me)continue
  if(!users.has(x.id))users.set(x.id,{id:x.id,audio:new Audio()})
  const u=users.get(x.id)
  if(u.session!==x.session){
   u.failed=false;closePeer(u);u.session=x.session
   if(x.session)startPeer(u)
  }
  if(!u.using)subscribe(u,true)
 }
 render()
}
$('direct').onchange=()=>send({direct:$('direct').checked})
$('mute').onclick=()=>{mic.enabled=!mic.enabled;$('mute').textContent=mic.enabled?'静音':'取消静音'}
$('leave').onclick=()=>finish('已退出')
$('play').onclick=()=>{room.startAudio();for(const u of users.values())if(u.audio.srcObject)u.audio.play().catch(()=>state('请允许音频播放'))}
window.onpagehide=()=>finish('已退出')
$('join').onclick=async event=>{
 event.preventDefault()
 if(ended)return location.reload()
 if(!preview&&!window.RTCPeerConnection)return warn('WebRTC 不可用')
 $('join').disabled=true;$('leave').disabled=false
 if(!preview)try{
  state('请求麦克风权限')
  mic=(await navigator.mediaDevices.getUserMedia({audio:true})).getAudioTracks()[0]
  if(ended)return mic.stop()
 }catch(e){return finish('无法采集麦克风 · '+e.message)}
 state('连接测试频道')
 socket=new WebSocket('wss://'+location.host+'/control')
 socket.onopen=()=>send({name:$('name').value,pin:$('pin').value,direct:$('direct').checked,mobile})
 socket.onclose=e=>finish(e.code===4001?'口令不正确或频道已满':'信令连接已关闭')
 const backlog=[]
 socket.onmessage=async e=>{
  const m=JSON.parse(e.data)
  if(m.list){roster=m.list;if(ready){if(preview)render();else reconcile()}return}
  if(m.from){
   if(!ready){backlog.push(m);return}
   const u=users.get(m.from);if(u?.session===m.session)u.receive(m.sdp);return
  }
  me=m.id;admin=m.admin;stun=m.stun
  if(preview&&m.preview){ready=true;render();state('已加入本机预览 · '+(admin?'管理员':'访客')+' · 未连接语音');return}
  try{
   const L=LivekitClient
   room=new L.Room({disconnectOnPageLeave:true})
   room.on(L.RoomEvent.TrackSubscribed,(track,pub,p)=>{
    const u=users.get(p.identity);if(u&&!u.using)play(u,track.mediaStreamTrack)
   })
   room.on(L.RoomEvent.TrackPublished,(pub,p)=>pub.setSubscribed(!users.get(p.identity)?.using))
   room.on(L.RoomEvent.Disconnected,()=>{if(ready)finish('LiveKit 连接已断开')})
   await room.connect('wss://'+location.host,m.token,{autoSubscribe:false})
   if(ended)return room.disconnect()
   await room.localParticipant.publishTrack(mic,{source:L.Track.Source.Microphone,audioPreset:{maxBitrate:48000},dtx:true})
   if(ended)return room.disconnect()
   ready=true;reconcile()
   for(const msg of backlog){const u=users.get(msg.from);if(u?.session===msg.session)u.receive(msg.sdp)}
   $('mute').disabled=$('play').disabled=false;state('已连接 LiveKit · '+(admin?'管理员':'成员'))
  }catch(e){if(!ended)warn('LiveKit 连接或发布失败 · '+e.message)}
 }
}
