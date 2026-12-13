<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {denoise,type Model} from './denoise'
import { mobile, startDirect } from './direct'
import { Plus, Pencil, Trash2, ArrowUp, ArrowDown, Settings2 } from 'lucide-vue-next'
import { Room, RoomEvent, Track } from 'livekit-client'
import { Mic, MicOff, PhoneOff, Volume2 } from 'lucide-vue-next'
import { ChevronDown, ChevronRight, Headphones, UserRound, AudioLines, MessageSquare, Send } from 'lucide-vue-next'
import AudioProfile from './AudioProfile.vue'
import {publishOptions,type Profile} from './profile'
type Channel = { id: number; parent: number; name: string; audio:Profile;inherit:boolean }
const editor=ref<InstanceType<typeof AudioProfile>>()
type Member = { id: string; channel: number; name: string; admin: boolean; blocked:boolean }
type ChatMessage = {id:number;name:string;text:string;at:string}
type Snapshot = { channels: Channel[]; members: Member[]; self: string; maxUsers?: number; voice?: boolean; chat?: ChatMessage[] }
const snapshot = ref<Snapshot>({ channels: [], members: [], self: '' })
const collapsed = ref(new Set<number>())
const me = computed(() => snapshot.value.members.find(m => m.id === snapshot.value.self))
const current = computed(() => snapshot.value.channels.find(c => c.id === me.value?.channel))
const profile=computed(()=>current.value?.audio??{level:6,kbps:48,music:false,stereo:false,dtx:true})
async function saveAudio(channel:number,audio:Profile,inherit:boolean){
  if(busy.value)throw Error('正在同步，请稍后重试')
  busy.value=true
  try{snapshot.value=await request<Snapshot>('audio',{channel,audio,inherit})}
  finally{busy.value=false}
}
const rows = computed(() => {
  const visible: { channel: Channel; level: number; children: boolean }[] = []
  const visited = new Set<number>()
  function walk(parent: number, level: number) {
    for (const channel of snapshot.value.channels.filter(c => c.parent === parent)) {
      if (visited.has(channel.id)) continue
      visited.add(channel.id)
      visible.push({ channel, level, children: snapshot.value.channels.some(c => c.parent === channel.id) })
      if (!collapsed.value.has(channel.id)) walk(channel.id, level + 1)
    }
  }
  walk(0, 0)
  return visible
})
const nickname = ref(''), password = ref(''), selected = ref(''), destination = ref(0)
const busy = ref(false), status = ref(''), target = computed(() => snapshot.value.members.find(m => m.id === selected.value))
let token = '', timer: number
async function request<T>(endpoint: string, body?: object): Promise<T> {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`/api/${endpoint}`, { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error((await res.text()).trim())
  return res.status === 204 ? undefined as T : res.json()
}
async function refresh() {
  snapshot.value = await request<Snapshot>('tree')
  if (!snapshot.value.self) token = ''
}
async function run(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true; status.value = ''
  try { await task() } catch (err) { status.value = err instanceof Error ? err.message : '操作失败' }
  finally { busy.value = false }
}
function join() {
  return run(async () => {
    const result = await request<{ token: string }>('join', { name: nickname.value, password: password.value })
    token = result.token; password.value = ''; await refresh()
  })
}
function change(channel: number) { if (me.value && me.value.channel !== channel) return run(async () => { snapshot.value = await request<Snapshot>('switch', { channel }) }) }
function move() { return run(async () => { if (target.value && destination.value) snapshot.value = await request<Snapshot>('move', { member: selected.value, channel: destination.value }) }) }
function leave() { return run(async () => { await request('leave', {}); token = ''; selected.value = ''; await refresh() }) }
const editing=ref(0), editError=ref('')
function closeTools(){
  editing.value=0
  selected.value=''
  editError.value=''
}
function selectMember(m:Member){
  closeTools()
  if(!me.value?.admin || m.id===me.value.id)return
  selected.value=m.id
  destination.value=m.channel
}
watch(()=>me.value?.id,closeTools)
const node=computed(()=>snapshot.value.channels.find(c=>c.id===editing.value))
const siblings=computed(()=>snapshot.value.channels.filter(c=>c.parent===node.value?.parent))
async function edit(action:string,id:number){
  if(busy.value)return
  let name=''
  if(action==='create'||action==='rename'){
    const value=window.prompt(action==='rename'?'重命名频道':id?'新增子频道':'新增顶级频道',action==='rename'?node.value?.name:'')
    if(value===null)return
    name=value.trim()
  }
  if(action==='delete'&&!window.confirm(`确认删除频道「${node.value?.name}」？`))return
  editError.value=''
  busy.value=true
  try{snapshot.value=await request<Snapshot>('channel',{action,channel:id,name});collapsed.value.delete(id)}
  catch(e){editError.value=e instanceof Error?e.message:'保存失败'}
  finally{busy.value=false}
}
async function poll() { if (busy.value) return; await run(refresh) }
onMounted(() => { void poll(); timer = window.setInterval(poll, 1500) })
onUnmounted(() => window.clearInterval(timer))
const draft=ref(''), chatError=ref(''), sendingChat=ref(false), chatLog=ref<HTMLElement>()
const chatMessages=computed(()=>snapshot.value.chat??[])
const formatChatTime=new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit'})
watch(()=>[me.value?.id,me.value?.channel].join(':'),()=>{draft.value='';chatError.value=''}, {flush:'sync'})
watch(()=>[current.value?.id,chatMessages.value.at(-1)?.id].join(':'),()=>{
  if(chatLog.value)chatLog.value.scrollTop=chatLog.value.scrollHeight
},{flush:'post'})
async function sendChat(){
  const sender=me.value, text=draft.value.trim()
  if(!sender||!text||busy.value||sendingChat.value)return
  sendingChat.value=true;busy.value=true;chatError.value=''
  try{
    snapshot.value=await request<Snapshot>('chat',{channel:sender.channel,text})
    draft.value=''
  }catch(e){chatError.value=e instanceof Error?e.message:'发送失败'}
  finally{busy.value=false;sendingChat.value=false}
}
let room: Room | undefined
const audioState = ref('未连接语音'), active = ref(false)
const players = new Set<HTMLMediaElement>()
const muted=ref(false)
const model=ref<Model>('off'),noiseState=ref('')
const useModel=computed(()=>mobile||profile.value.music||profile.value.stereo?'off':model.value)
let processing:AbortController|undefined
function stopProcessing(){processing?.abort();processing=undefined;noiseState.value=''}
async function stopMic(r:Room){
 const track=r.localParticipant.getTrackPublication(Track.Source.Microphone)?.track
 track?.stop();stopProcessing()
 if(track)await r.localParticipant.unpublishTrack(track,true)
}
async function publishMic(r:Room){
  const p=profile.value
  const chosen=useModel.value
  if(chosen==='off'){
    const pub=await r.localParticipant.setMicrophoneEnabled(true,capture.value,publishOptions(p))
    if(room!==r)pub?.track?.stop()
    return
  }
  stopProcessing()
  const controller=processing=new AbortController()
  noiseState.value='正在加载 AI 降噪'
  try{
    const track=await denoise(chosen,capture.value,controller.signal,()=>{
      if(processing!==controller||room!==r)return
      muted.value=true;syncDirect()
      void stopMic(r).catch(()=>{if(room===r)hangup()})
      noiseState.value='AI 降噪已停止，麦克风已静音'
    })
    controller.signal.throwIfAborted()
    await r.localParticipant.publishTrack(track,{...publishOptions(p),source:Track.Source.Microphone})
    controller.signal.throwIfAborted()
    noiseState.value='AI 降噪已启用'
  }catch(error){
    if(controller.signal.aborted)throw error
    muted.value=true
    await stopMic(r)
    noiseState.value='AI 降噪启动失败，麦克风已静音'
  }
}
let closing=Promise.resolve()
const changingMic=ref(false), playbackBlocked=ref(false)
const allowDirect=ref(false), outputVolume=ref(100)
const settings=ref<HTMLDialogElement>(), devices=ref<MediaDeviceInfo[]>([])
const input=ref(''), output=ref(''),theme=ref('dark'), audioError=ref('')
const echo=ref(true), gain=ref(true), suppression=ref(true)
const capture=computed(()=>({
 deviceId:input.value||undefined,channelCount:profile.value.stereo?2:1,
 echoCancellation:!profile.value.music&&echo.value,
 autoGainControl:!profile.value.music&&gain.value,
 noiseSuppression:!profile.value.music&&useModel.value==='off'&&suppression.value
}))
const sinkAvailable='setSinkId' in HTMLMediaElement.prototype
const storageKey='quietzone.settings.v1'
try{
 const saved=JSON.parse(localStorage.getItem(storageKey)||'{}')
 allowDirect.value=!mobile&&saved.direct===true
 if(['rn','gt','dp'].includes(saved.model))model.value=saved.model
 echo.value=saved.echo!==false
 gain.value=saved.gain!==false
 suppression.value=saved.suppression!==false
 if(Number.isInteger(saved.volume)&&saved.volume>=0&&saved.volume<=100)outputVolume.value=saved.volume
 theme.value=saved.theme==='light'?'light':'dark'
 if(typeof saved.input==='string')input.value=saved.input
 if(sinkAvailable&&typeof saved.output==='string')output.value=saved.output
}catch{}
async function listDevices(){
 try{devices.value=await navigator.mediaDevices.enumerateDevices()}catch{audioError.value='无法读取设备，请检查浏览器权限'}
}
function openSettings(){audioError.value='';settings.value?.showModal();void listDevices()}
async function setOutput(player:HTMLMediaElement){
 player.volume=outputVolume.value/100
 if(sinkAvailable)try{await player.setSinkId(output.value)}catch{audioError.value='播放设备不可用，请选择系统默认设备'}
}
watch([input,output,theme,allowDirect,outputVolume,model,echo,gain,suppression],()=>{
 try{localStorage.setItem(storageKey,JSON.stringify({direct:allowDirect.value,volume:outputVolume.value,input:input.value,output:output.value,theme:theme.value,model:model.value,echo:echo.value,gain:gain.value,suppression:suppression.value}))}catch{audioError.value='浏览器不允许记住设置'}
})
watch([output,outputVolume],()=>document.querySelectorAll<HTMLMediaElement>('audio[data-qz-voice]').forEach(setOutput))
const routes=ref(new Set<string>())
let stopDirect:(()=>void)|undefined
function syncDirect(){
  stopDirect?.();stopDirect=undefined
  if(!room||!me.value||mobile||me.value.blocked||!allowDirect.value||muted.value||audioState.value!=='已连接语音')return
  const track=room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack
  if(track?.readyState==='live'){
    try{stopDirect=startDirect(room,token,me.value.channel,track,routes.value,setOutput,profile.value)}catch{/* SFU remains subscribed */}
  }
}
watch([allowDirect,()=>me.value?.blocked],syncDirect)
function policy(m:Member){return run(async()=>{
 snapshot.value=await request<Snapshot>('direct-policy',{member:m.id,action:m.blocked?'allow':'block'})
})}
async function resumePlayback(){
 const r=room
 if(!r)return
 const results=await Promise.allSettled([...players].map(player=>player.play()))
 if(room===r)playbackBlocked.value=results.some(result=>result.status==='rejected')
}
function hangup() {
  playbackBlocked.value=false
  stopProcessing()
  stopDirect?.();stopDirect=undefined
  const previous = room
  room = undefined
  active.value = false
  audioState.value = '未连接语音'
  for (const player of players) { player.pause(); player.srcObject = null; player.remove() }
  players.clear()
  if (previous) {
    for(const pub of previous.localParticipant.audioTrackPublications.values()) pub.track?.stop()
    const pending = previous.disconnect()
    closing=Promise.all([closing,pending]).then(()=>{}).catch(()=>{audioState.value='断开旧语音失败'})
  }
}
async function connectAudio() {
  const channel = me.value?.channel
  if (!channel || room) return
  const next = room = new Room({audioCaptureDefaults:capture.value})
  active.value = true
  audioState.value = '正在连接语音'
  const attached = new Map<object,HTMLMediaElement>()
  next.on(RoomEvent.TrackSubscribed, (track,pub,participant) => {
    const peer=participant.identity.split('-')[0]
    if(routes.value.has(peer)){pub.setSubscribed(false);return}
    if (room !== next || track.kind !== Track.Kind.Audio) return
    if(attached.has(track))return
    const player = track.attach()
    player.dataset.qzVoice='true'
    player.dataset.peer=peer
    void setOutput(player)
    attached.set(track,player)
    players.add(player)
    document.body.append(player)
    player.play().catch(() => { if(room===next&&players.has(player)) playbackBlocked.value=true })
  })
  next.on(RoomEvent.TrackUnsubscribed, track => {
    const player=attached.get(track)
    attached.delete(track)
    if(player && room===next && players.delete(player)){
      track.detach(player)
      player.pause(); player.srcObject=null; player.remove()
    }
  })
  next.on(RoomEvent.Disconnected, async () => {
    if(room!==next)return
    try{const fresh=await request<Snapshot>('tree');if(room===next&&fresh.members.find(m=>m.id===fresh.self)?.channel!==channel)snapshot.value=fresh}
    catch{/* fall through to disconnect */}
    if(room===next)hangup()
  })
  try {
    await closing
    if(room!==next || audioState.value==='断开旧语音失败') { if(room===next)hangup(); return }
    const grant = await request<{url:string;token:string}>('voice',{channel})
    if(room!==next) return
    await next.connect(location.origin.replace(/^http/,'ws'),grant.token)
    if(room!==next) { await next.disconnect(); return }
    if(!muted.value) await publishMic(next)
    if(room!==next) { await next.disconnect(); return }
    audioState.value='已连接语音'
    syncDirect()
  } catch {
    if(room===next) { hangup(); audioState.value='语音连接失败，请检查服务与麦克风权限' }
  }
}
watch(()=>{
  const state=snapshot.value
  const id=state.members.find(member=>member.id===state.self)?.channel
  return JSON.stringify([id,state.channels.find(c=>c.id===id)?.audio,useModel.value,capture.value])
},()=>{
  const channel=me.value?.channel
  const follow=active.value && channel && snapshot.value.voice
  hangup()
  if (!channel) muted.value=false
  if (follow) void connectAudio()
}, {flush:'sync'})
onMounted(()=>window.addEventListener('pagehide',hangup))
onUnmounted(()=>{window.removeEventListener('pagehide',hangup);hangup()})
const menu=ref<{x:number;y:number}|null>(null)
const focusChannel=computed(()=>node.value??current.value)
const drag=ref(0), anchor=ref(-1), zone=ref('')
const draggedMember=ref('')
let expandTimer:number|undefined
function select(id:number){closeTools();editing.value=id;menu.value=null}
function popup(e:MouseEvent){menu.value={x:Math.max(4,Math.min(e.clientX,innerWidth-210)),y:Math.max(4,Math.min(e.clientY,innerHeight-325))}}
function resetDrag(){drag.value=0;draggedMember.value='';anchor.value=-1;zone.value='';clearTimeout(expandTimer)}
function canDragMember(m:Member){return !!me.value?.admin&&me.value.id!==m.id}
function startMemberDrag(e:DragEvent,m:Member){
 if(!canDragMember(m)||!e.dataTransfer){e.preventDefault();return}
 resetDrag();dismiss();draggedMember.value=m.id
 e.dataTransfer.effectAllowed='move'
 e.dataTransfer.setData('text/plain',m.name)
}
function memberForDrop(id:number){
 const m=snapshot.value.members.find(m=>m.id===draggedMember.value)
 return id&&m&&canDragMember(m)&&m.channel!==id?m:undefined
}
function depart(e:DragEvent,id:number){
 if(draggedMember.value&&anchor.value===id&&!(e.relatedTarget instanceof Node&&(e.currentTarget as HTMLElement).contains(e.relatedTarget))){anchor.value=-1;zone.value=''}
}
function over(e:DragEvent,id:number){
 if(draggedMember.value){
  if(memberForDrop(id)&&!busy.value){
   e.preventDefault()
   if(e.dataTransfer)e.dataTransfer.dropEffect='move'
   anchor.value=id;zone.value='inside'
  }else{anchor.value=-1;zone.value=''}
  return
 }
 if(!drag.value||drag.value===id)return
 e.preventDefault()
 const box=(e.currentTarget as HTMLElement).getBoundingClientRect()
 const y=(e.clientY-box.top)/box.height
 const mode=!id?'root':y<.25?'before':y>.75?'after':'inside'
 if(anchor.value===id&&mode===zone.value)return
 clearTimeout(expandTimer);anchor.value=id;zone.value=mode
 if(mode==='inside')expandTimer=window.setTimeout(()=>collapsed.value.delete(id),600)
}
async function place(action:string,id:number,to:number){
 resetDrag();menu.value=null
 if(!me.value?.admin||!id||!action)return
 try{
  snapshot.value=await request<Snapshot>('channel',{action,channel:id,anchor:to})
  const parent=snapshot.value.channels.find(c=>c.id===id)?.parent
  if(parent)collapsed.value.delete(parent)
  select(id)
 }catch(e){editError.value=e instanceof Error?e.message:'移动失败'}
}
function drop(e:DragEvent,id:number){
 if(draggedMember.value){
  const m=memberForDrop(id)
  resetDrag()
  if(m&&!busy.value){pick(m);destination.value=id;void move()}
  return
 }
 over(e,id);if(drag.value!==id&&anchor.value===id)void place(zone.value,drag.value,id);else resetDrag()}
function pick(m:Member){closeTools();selected.value=m.id;destination.value=m.channel;menu.value=null}
async function toggleMic(){
  const r=room
  if(!r||changingMic.value)return
  changingMic.value=true
  const enable=muted.value
  if(!enable){muted.value=true;syncDirect()}
  try{
    if(enable){
      muted.value=false
      await publishMic(r)
    }else await stopMic(r)
    if(room===r)syncDirect()
    else await r.disconnect()
  }catch{if(room===r){hangup();editError.value='麦克风切换失败，已断开语音'}}
  finally{changingMic.value=false}
}
function moveHere(id:string){if(me.value&&target.value?.id===id){destination.value=me.value.channel;void move()}}
function dismiss(){menu.value=null}
function escape(e:KeyboardEvent){if(e.key==='Escape')dismiss()}
onMounted(()=>{window.addEventListener('click',dismiss);window.addEventListener('keydown',escape)})
onUnmounted(()=>{resetDrag();window.removeEventListener('click',dismiss);window.removeEventListener('keydown',escape)})
</script>
<template>
<div class="workspace desk" :data-theme="theme">
 <AudioProfile v-if="me?.admin" ref="editor" :save="saveAudio"/>
 <header class="top"><div class="brand"><span class="mark"><AudioLines :size="21"/></span>QuietZone</div><span>{{me?.name || '未加入'}} {{me?.admin?' · 管理员':''}}</span><button @click="openSettings"><Settings2/>设置</button></header>
 <dialog ref="settings" class="preferences" aria-labelledby="settings-title">
  <div class="section-heading"><h2 id="settings-title">设置</h2><button @click="settings?.close()">完成</button></div>
  <fieldset><legend>语音设备</legend>
   <label>麦克风<select v-model="input"><option value="">系统默认</option><option v-for="(d,i) in devices.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default')" :key="d.deviceId" :value="d.deviceId">{{d.label||`麦克风 ${i+1}`}}</option></select></label>
   <label>扬声器<select v-model="output" :disabled="!sinkAvailable"><option value="">系统默认</option><option v-for="(d,i) in devices.filter(d=>d.kind==='audiooutput'&&d.deviceId&&d.deviceId!=='default')" :key="d.deviceId" :value="d.deviceId">{{d.label||`扬声器 ${i+1}`}}</option></select></label>
   <label>播放音量 {{outputVolume}}%<input type="range" min="0" max="100" v-model.number="outputVolume"></label>
   <p class="hint">设备列表不完整时，请先连接语音授权麦克风，再打开设置。</p>
  </fieldset>
  <fieldset><legend>麦克风处理</legend>
   <label>AI 降噪<select v-model="model" :disabled="mobile||profile.music||profile.stereo"><option value="off">关闭</option><option value="rn">RNNoise</option><option value="gt">GTCRN</option><option value="dp">DPDFNet</option></select></label>
   <label><input type="checkbox" v-model="echo" :disabled="profile.music"> 回声消除</label>
   <label><input type="checkbox" v-model="gain" :disabled="profile.music"> 自动增益</label>
   <label><input type="checkbox" :checked="capture.noiseSuppression" @change="suppression=!suppression" :disabled="profile.music||useModel!=='off'"> 浏览器降噪</label>
  </fieldset>
  <fieldset><legend>连接方式</legend>
   <p v-if="mobile||profile.music||profile.stereo" class="hint">{{mobile?'移动端不加载模型':profile.music?'音乐模式不启用 AI 降噪':'双声道不启用 AI 降噪'}}</p>
   <label><input type="checkbox" v-model="allowDirect" :disabled="mobile||me?.blocked"> 允许 P2P 直连</label>
   <p class="hint">{{mobile?'移动端仅通过服务器转发。':me?.blocked?'管理员已禁止你直连。':'双方开启后优先直连，可能向对方暴露公网 IP。直连失败时由服务器转发。'}}</p>
   <p>{{active?`直连 ${routes.size} 人 · 保留 SFU 连接`:'未连接语音'}}</p>
  </fieldset>
  <label>外观<select v-model="theme"><option value="dark">深色</option><option value="light">浅色</option></select></label>
  <p role="alert">{{audioError}}</p><small>设置即时生效，保存在此浏览器。</small>
 </dialog>
 <div class="panes">
 <aside @scroll="dismiss">
 <div class="section-heading"><h2>频道</h2><span class="tag">{{snapshot.members.length}} / {{snapshot.maxUsers??'…'}}</span><button v-if="me?.admin" @click="edit('create',0)"><Plus/>新增频道</button></div>
 <div v-for="{channel:c,level,children} in rows" :key="c.id" class="branch" :style="{paddingLeft:Math.min(level*16,96)+'px'}">
 <div class="line" :class="[anchor===c.id?zone:'',{chosen:!target&&focusChannel?.id===c.id}]" @dragover="over($event,c.id)" @dragleave="depart($event,c.id)" @drop.prevent="drop($event,c.id)" @contextmenu.prevent="select(c.id);popup($event)">
 <button v-if="children" class="disclose" :aria-expanded="!collapsed.has(c.id)" :aria-label="'展开或折叠 '+c.name" @click="collapsed.has(c.id)?collapsed.delete(c.id):collapsed.add(c.id)"><ChevronRight v-if="collapsed.has(c.id)"/><ChevronDown v-else/></button><span v-else class="space"></span>
 <button class="tree-name" :draggable="!!me?.admin" @dragstart="drag=c.id;$event.dataTransfer?.setData('text/plain',String(c.id))" @dragend="resetDrag" @click="select(c.id)" @dblclick="change(c.id)" @keydown.enter.prevent="change(c.id)"><Headphones/>{{c.name}}</button>
 <button v-if="me?.admin" :title="'管理 '+c.name" @click="select(c.id)"><Settings2/></button></div>
 <button v-for="m in snapshot.members.filter(m=>m.channel===c.id)" :key="m.id" class="tree-member" :class="{chosen:selected===m.id}" :draggable="canDragMember(m)" @dragstart="startMemberDrag($event,m)" @dragend="resetDrag" @click="pick(m)" @contextmenu.prevent="pick(m);popup($event)"><UserRound/>{{m.name}}<small v-if="m.id===me?.id">你</small></button>
 </div>
 <div v-if="drag" class="rootzone" :class="{inside:anchor===0}" @dragover="over($event,0)" @drop.prevent="drop($event,0)">移到顶级</div>
 </aside>
 <section class="details" @scroll="dismiss">
 <template v-if="!me"><h1>连接服务器</h1><form @submit.prevent="join"><label>昵称<input v-model="nickname" maxlength="24"></label><label>服务器或管理员口令（未设置可留空）<input type="password" v-model="password"></label><button class="primary">加入</button></form></template>
 <template v-else-if="target"><span class="label">成员详情</span><h1>{{target.name}}</h1><p>{{target.admin?'管理员':'访客'}} · {{snapshot.channels.find(c=>c.id===target?.channel)?.name}}</p>
 <p v-if="target.id!==me.id&&target.channel===me.channel&&active">{{routes.has(target.id)?'P2P 直连':'SFU 优先或等待音轨'}}</p>
 <button v-if="me.admin&&target.id!==me.id" @click="policy(target)">{{target.blocked?'允许直连':'禁止直连'}}</button>
 <form v-if="me.admin&&target.id!==me.id" @submit.prevent="move"><label>目标频道<select v-model="destination"><option v-for="r in rows" :key="r.channel.id" :value="r.channel.id">{{r.channel.name}}</option></select></label><button :disabled="destination===target.channel">移动</button></form></template>
 <template v-else-if="focusChannel"><span class="label">频道详情 · {{snapshot.channels.find(c=>c.id===focusChannel?.parent)?.name??'顶级'}}</span><h1>{{focusChannel.name}}</h1>
 <p class="hint">Opus · {{focusChannel.audio.level?`第 ${focusChannel.audio.level} 档`:'自定义'}} · {{focusChannel.audio.kbps}} kbps · {{focusChannel.audio.music?'音乐':'语音'}} · {{focusChannel.audio.stereo?'双声道':'单声道'}}{{focusChannel.inherit?' · 跟随父频道':''}}</p>
 <button v-if="me.admin" @click="editor?.open(focusChannel)"><Settings2/>频道音质</button>
 <button v-if="focusChannel.id!==me.channel" class="primary" @click="change(focusChannel.id)"><Headphones/>进入频道</button>
 <div v-if="me.admin&&node" class="tools"><button title="新增子频道" @click="edit('create',node.id)"><Plus/>新增子频道</button><button title="重命名" @click="edit('rename',node.id)"><Pencil/>重命名</button><button title="上移" :disabled="siblings[0]?.id===node.id" @click="edit('up',node.id)"><ArrowUp/>上移</button><button title="下移" :disabled="siblings.at(-1)?.id===node.id" @click="edit('down',node.id)"><ArrowDown/>下移</button><button title="删除频道" class="leave" :disabled="node.id===1" @click="edit('delete',node.id)"><Trash2/>删除频道</button></div>
 <h2>频道成员 · {{snapshot.members.filter(m=>m.channel===focusChannel?.id).length}}</h2><button v-for="m in snapshot.members.filter(m=>m.channel===focusChannel?.id)" :key="m.id" @click="pick(m)"><UserRound/>{{m.name}}</button></template>
 <p role="alert">{{editError||status}}</p>
 <section v-if="current" class="channel-chat" aria-labelledby="channel-chat-heading">
 <h2 id="channel-chat-heading"><MessageSquare/> 频道聊天 <span class="hint">· {{current.name}}</span></h2>
 <div ref="chatLog" class="chat-log" role="log" aria-label="频道消息">
 <p v-if="!chatMessages.length" class="hint">暂无消息</p>
 <article v-for="msg in chatMessages" :key="msg.id" class="chat-message">
 <div><b>{{msg.name}}</b> <time :datetime="msg.at">{{formatChatTime.format(new Date(msg.at))}}</time></div>
 <p>{{msg.text}}</p>
 </article>
 </div>
 <form @submit.prevent="sendChat">
 <input v-model="draft" aria-label="频道消息" placeholder="输入消息" maxlength="500" autocomplete="off" :readonly="sendingChat">
 <button class="primary" :disabled="!draft.trim()||sendingChat"><Send/>发送</button>
 </form>
 <p v-if="chatError" role="alert">{{chatError}}</p>
 </section>
 </section></div>
 <footer><div><strong>{{current?.name||'未加入'}}</strong><div class="hint">{{snapshot.voice?audioState:'语音服务未启用'}}<span v-if="noiseState"> · {{noiseState}}</span></div></div>
 <button v-if="active&&playbackBlocked" @click="resumePlayback"><Volume2/>启用播放</button>
 <button v-if="active" :disabled="changingMic||audioState!=='已连接语音'" @click="toggleMic"><MicOff v-if="muted"/><Mic v-else/>{{muted?'取消静音':'静音'}}</button>
 <button :disabled="!me||!snapshot.voice" @click="active?hangup():connectAudio()"><PhoneOff v-if="active"/><Headphones v-else/>{{active?'断开语音':'连接语音'}}</button><button v-if="me" class="leave" @click="leave">退出</button></footer>
 <div v-if="menu" class="popup" :style="{left:menu.x+'px',top:menu.y+'px'}">
 <template v-if="target"><button @click="change(target.channel)"><Headphones/>进入所在频道</button><button v-if="me?.admin&&target.id!==me.id" @click="moveHere(target.id)">移到我的频道</button></template>
 <template v-else-if="node"><button v-if="me" @click="change(node.id)"><Headphones/>进入频道</button><template v-if="me?.admin"><button @click="editor?.open(node)">频道音质</button><button @click="edit('create',node.id)"><Plus/>新增子频道</button><button @click="edit('rename',node.id)"><Pencil/>重命名</button><button @click="edit('up',node.id)"><ArrowUp/>上移</button><button @click="edit('down',node.id)"><ArrowDown/>下移</button><button v-if="node.parent" @click="place('root',node.id,0)">移到顶级</button><button class="leave" :disabled="node.id===1" @click="edit('delete',node.id)"><Trash2/>删除频道</button></template></template></div>
</div></template>
<style>
.preferences{background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:14px;width:min(94vw,490px);padding:20px;max-height:90dvh;overflow:auto}
.preferences::backdrop{background:#0008}.preferences fieldset{border:1px solid var(--line);border-radius:10px;margin:14px 0;padding:14px;min-width:0}
.preferences label{display:flex;align-items:center;gap:8px;margin:8px 0}.preferences select,.preferences input[type=range]{margin-left:auto;width:60%;min-width:0;accent-color:var(--accent)}
.preferences legend{color:var(--accent);font-weight:600}.preferences small{color:var(--muted)}
.desk{height:100dvh;display:grid;grid-template-rows:auto minmax(0,1fr) auto;overflow:hidden}.desk .top{height:54px}.desk button{display:inline-flex;gap:7px;align-items:center;min-height:34px;overflow-wrap:anywhere}.desk svg{width:16px;height:16px;flex:none}.desk .panes{display:grid;grid-template-columns:clamp(260px,25%,370px) minmax(0,1fr);min-height:0}.desk aside,.desk .details{overflow:auto;padding:14px;overflow-wrap:anywhere}.desk aside{background:var(--panel);border-right:1px solid var(--line)}.desk .details{padding:26px}.desk h1,.desk h2{margin:10px 0}.desk .line,.desk footer,.desk .tools{display:flex;align-items:center}.desk .tools{flex-wrap:wrap;gap:6px;margin:14px 0}.desk .line button,.desk .tree-member,.desk .popup button{background:transparent;border:0;text-align:left;padding:6px}.desk .line button:hover,.desk .popup button:hover,.desk .tree-member:hover,.desk .chosen{background:var(--selection);color:var(--accent)}.desk .space,.desk .disclose{flex:0 0 28px}.desk .tree-name{flex:1;min-width:0}.desk .tree-member{margin-left:46px;width:calc(100% - 46px)}.desk .tree-member[draggable=true]{cursor:grab}.desk .before{box-shadow:inset 0 2px var(--accent)}.desk .after{box-shadow:inset 0 -2px var(--accent)}.desk .inside{outline:2px solid var(--accent)}.rootzone{position:sticky;bottom:0;background:var(--panel);border:1px dashed var(--muted);padding:12px;text-align:center}.desk footer{padding:10px 16px;background:var(--panel);border-top:1px solid var(--line);gap:8px;flex-wrap:wrap}.desk footer>div{margin-right:auto;overflow-wrap:anywhere}.desk .popup{position:fixed;z-index:10;background:var(--panel);border:1px solid var(--line);border-radius:7px;padding:5px;width:195px;max-height:90dvh;overflow:auto;box-shadow:0 6px 25px #0005}.desk .popup button{display:flex;width:100%}.desk select{max-width:100%;height:36px}.desk [role=alert]{color:var(--danger)}@media(max-width:650px){.desk .panes{grid-template-columns:100%;grid-template-rows:45% 55%}.desk .details{padding:12px}.desk .top{padding:0 10px}.desk form{grid-template-columns:1fr}.desk footer{padding:6px}}
.channel-chat{margin-top:16px;border-top:1px solid var(--line);padding-top:4px}
.channel-chat h2{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:1rem}
.chat-log{height:clamp(120px,28dvh,340px);overflow:auto;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background:var(--panel)}
.chat-message+ .chat-message{margin-top:8px}.chat-message time{color:var(--muted);font-size:.8em}
.chat-message p{margin:2px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.desk .channel-chat form{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin-top:8px}
.channel-chat input{min-width:0}.channel-chat button{white-space:nowrap}
</style>
