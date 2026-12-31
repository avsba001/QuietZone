<script setup lang="ts">
import { nextTick, computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {chatImage} from './chat'
import {audio,gate,monitor} from './voice'
import {denoise,type Model} from './denoise'
import { mobile, startDirect, type DirectDiagnostics } from './direct'
import { sampleSfuDiagnostics } from './sfu-stats'
import type { P2PFailure, RateState } from './link-stats'
import { Lock, Plus, Pencil, Trash2, ArrowUp, ArrowDown, Settings2 } from 'lucide-vue-next'
import { Room, RoomEvent, Track } from 'livekit-client'
import { Mic, MicOff, PhoneOff, Volume2, VolumeX } from 'lucide-vue-next'
import { ChevronDown, ChevronRight, Headphones, UserRound, AudioLines, MessageSquare, Send, ImagePlus } from 'lucide-vue-next'
import AudioProfile from './AudioProfile.vue'
import MemberAvatar from './MemberAvatar.vue'
import ChannelLandscape from './ChannelLandscape.vue'
import { Menu, X, Sun, Moon, Users, Network, Sparkles } from 'lucide-vue-next'
import VoiceLinks, {type LinkReport} from './VoiceLinks.vue'
import {publishOptions,type Profile} from './profile'
import {VoiceAnnouncements,preloadSpeech} from './notify'
type Channel = { locked:boolean; passwordInherited:boolean; id: number; parent: number; name: string; audio:Profile;inherit:boolean }
const editor=ref<InstanceType<typeof AudioProfile>>()
type Member = { id: string; channel: number; name: string; admin: boolean; blocked:boolean;forced:boolean;muted:boolean;moderation:number;pref?:string }
type ChatMessage = {id:number;image:string;name:string;text:string;at:string}
type Snapshot = { channels: Channel[]; members: Member[]; self: string; maxUsers?: number; voice?: boolean; revision:number;epoch?:number;images?:boolean;title?:string }
const state = ref<Snapshot>({ channels: [], members: [], self: '', revision:0 })
const announce=ref(true)
const announcer=new VoiceAnnouncements(announce.value)
watch(announce,on=>{announcer.enabled=on})
const snapshot=computed<Snapshot>({
 get:()=>state.value,
 set:next=>{
   if(next.self&&(!(token||cookieSession)||(state.value.self&&next.self!==state.value.self)))return
   if(next.self!==state.value.self||next.revision>=state.value.revision)state.value=next
 }
})
watch(snapshot,s=>announcer.update(s.members,s.self,s.members.find(m=>m.id===s.self)?.channel))
const defaultTitle='quietzone 频道树'
watch(()=>snapshot.value.title,title=>{document.title=title||defaultTitle},{immediate:true})
const titleDraft=ref('')
const titleFeedback=ref('')
async function saveTitle(){
 if(busy.value)return
 busy.value=true;titleFeedback.value=''
 try{snapshot.value=await request<Snapshot>('site-title',{title:titleDraft.value});titleDraft.value=snapshot.value.title||defaultTitle;titleFeedback.value='已保存'}
 catch(err){titleFeedback.value=err instanceof Error?err.message:'保存失败'}
 finally{busy.value=false}
}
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
const nickname = ref(''), password = ref(''), rememberLogin = ref(true), selected = ref(''), destination = ref(0)
const view=ref<'chat'|'members'|'links'>('chat'), channelDrawer=ref(false)
const busy = ref(false), status = ref(''), target = computed(() => snapshot.value.members.find(m => m.id === selected.value))
let token = '', cookieSession = false
const tabStandby = ref(true)
const voiceNotice = ref('')
let tabLeader = false, voicePaused = false, voiceRetry: number|undefined
async function request<T>(endpoint: string, body?: object): Promise<T> {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`/api/${endpoint}`, { headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) })
  if (!res.ok) throw Object.assign(new Error((await res.text()).trim()), { status: res.status })
  return res.status === 204 ? undefined as T : res.json()
}
async function refresh() {
  const next = await request<Snapshot>('tree')
  if (next.self) cookieSession = true
  else { token = ''; cookieSession = false }
  snapshot.value = next
}
async function run(task: () => Promise<void>) {
  if (busy.value) return
  busy.value = true; status.value = ''
  try { await task() } catch (err) { status.value = err instanceof Error ? err.message : '操作失败' }
  finally { busy.value = false }
}
function preferenceID(){
 const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
 try{
   const old=localStorage.getItem('quietzone.peer')
   if(old&&/^[a-f0-9]{32}$/.test(old))return old
   localStorage.setItem('quietzone.peer',id)
 }catch{}
 return id
}
try{nickname.value=localStorage.getItem('quietzone.nickname')||''}catch{}
const validNickname=computed(()=>/[^\s\p{Cc}\p{Cf}\p{M}\u2800\u3164]/u.test(nickname.value))
function join() {
  if(!validNickname.value)return
  preloadSpeech()
  if(snapshot.value.voice)try{audio()}catch{/* Allow text chat without Web Audio. */}
  return run(async () => {
    const name=nickname.value.trim()
    const result = await request<{ token: string }>('join', { pref: preferenceID(), name, password: password.value, remember: rememberLogin.value })
    try{localStorage.setItem('quietzone.nickname',name)}catch{}
    token = result.token; password.value = ''; voicePaused = false; takeOverTab(); await refresh()
  })
}
const accessDialog = ref<HTMLDialogElement>()
const accessTarget = ref<Channel>()
const accessMode = ref('enter'), accessPassword = ref(''), accessError = ref('')
const rememberAccess = ref(false)
function openAccess(c: Channel, edit = true) {
  accessTarget.value = c
  accessMode.value = edit ? (c.passwordInherited ? 'inherit' : 'set') : 'enter'
  accessError.value = accessPassword.value = ''
  rememberAccess.value = false
  nextTick(() => accessDialog.value?.showModal())
}
function change(channel: number) {
  if (!me.value || me.value.channel === channel) return
  return run(async () => {
    try {
      snapshot.value = await request<Snapshot>('switch', { channel })
    } catch (err) {
      const c = snapshot.value.channels.find(item => item.id === channel)
      if (!c || (err as {status?:number}).status !== 403) throw err
      openAccess(c, false)
    }
  })
}
function submitAccess() {
  const channel = accessTarget.value?.id, action = accessMode.value
  const enter = action === 'enter'
  return run(async () => {
    accessError.value = ''
    try {
      snapshot.value = await request<Snapshot>(enter ? 'switch' : 'channel-password', {
        channel, action, remember: enter && rememberAccess.value,
        password: enter || action === 'set' ? accessPassword.value : undefined
      })
      accessDialog.value?.close()
    } catch (err) {
      accessError.value = err instanceof Error ? err.message : '操作失败'
    } finally {
      accessPassword.value = ''
    }
  })
}

function move() { return run(async () => { if (target.value && destination.value) snapshot.value = await request<Snapshot>('move', { member: selected.value, channel: destination.value }) }) }
function leave() { return run(async () => { await request('leave', {}); if(tabLeader)releaseTabLease(); tabLeader=false; tabStandby.value=true; voicePaused=false; voiceNotice.value=''; clearVoiceRetry(); closeEvents(); token = ''; cookieSession = false; selected.value = ''; snapshot.value={channels:[],members:[],self:'',revision:0}; await refresh() }) }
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
const draft=ref(''), chatError=ref(''), sendingChat=ref(false), chatLog=ref<HTMLElement>()
const chatMessages=ref<ChatMessage[]>([]), limit=ref(50), online=ref(false)
const filePicker=ref<HTMLInputElement>(), preview=ref<HTMLDialogElement>(), picture=ref('')
const formatChatTime=new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit'})
let socket:WebSocket|undefined, retry=0, delay=800, entryRevision=0
try{
 const saved=Number(localStorage.getItem('quietzone.chatLimit'))
 if([10,25,50,100,200].includes(saved))limit.value=saved
}catch{}
function trimMessages(){
 const list=chatMessages.value
 let bytes=0
 for(let i=list.length-1;i>=0;i--){
   bytes+=list[i].image.length
   if(list.length-i>limit.value||bytes>16*1024*1024){list.splice(0,i+1);break}
 }
}
watch(limit,()=>{
 trimMessages()
 try{localStorage.setItem('quietzone.chatLimit',String(limit.value))}catch{}
})
watch(()=>[me.value?.id,snapshot.value.epoch].join(':'),()=>{
 entryRevision=snapshot.value.revision
 chatMessages.value=[];draft.value='';chatError.value='';sendingChat.value=false
 preview.value?.close();picture.value=''
},{flush:'sync'})
watch(()=>chatMessages.value.at(-1)?.id,()=>{
 if(chatLog.value)chatLog.value.scrollTop=chatLog.value.scrollHeight
},{flush:'post'})

function closeEvents(){
 announcer.reset()
 window.clearTimeout(retry)
 const old=socket
 socket=undefined;online.value=false;sendingChat.value=false
 old?.close()
}
function connectEvents(){
 closeEvents()
 if(tabStandby.value||(!token&&!cookieSession))return
 const ws=socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/api/events')
 ws.onopen=()=>{if(socket===ws){ws.send(JSON.stringify({token}));sendMute()}}
 ws.onmessage=e=>{
   if(socket!==ws)return
   const data=JSON.parse(e.data)
   if(data.channels){
     snapshot.value=data
     delay=800;online.value=true
   }else if(data.error){
     chatError.value=data.error;sendingChat.value=false
   }else if(data.channel===me.value?.channel&&data.revision>=entryRevision){
     if(data.sender===snapshot.value.self){
       if(data.text)draft.value=''
       sendingChat.value=false
     }
     chatMessages.value.push(data)
     trimMessages()
   }
 }
 ws.onclose=e=>{
   if(socket!==ws)return
   if(sendingChat.value)chatError.value='连接中断，发送结果未知，未自动重发'
   closeEvents()
   if(e.code===4002){
     tabClaimCooldown=Date.now()+4000
     if(readTabLease()?.id===tabId)dropOwnTabLease()
     stepDownTab('此登录已在另一个标签页使用；点击「在此页继续」或切回本页即可接管')
     return
   }
   if(e.code===4001){
     token='';cookieSession=false;snapshot.value={channels:[],members:[],self:'',revision:0}
     status.value='登录已过期，请重新加入'
     void (async()=>{try{await refresh();if(snapshot.value.self){status.value='';connectEvents();if(tabLeader&&snapshot.value.voice&&!active.value&&!voicePaused)void connectAudio()}else{tabLeader=false;tabStandby.value=true;if(readTabLease()?.id===tabId)dropOwnTabLease()}}catch{}})()
   }else if((token||cookieSession)&&!tabStandby.value){
     retry=window.setTimeout(connectEvents,delay)
     delay=Math.min(delay*2,8000)
   }
 }
}
const TAB_LEASE_KEY='quietzone.tabLeader', TAB_LEASE_MS=9000
const tabId=typeof crypto.randomUUID==='function'?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
let tabCoordStarted=false, tabChannel:BroadcastChannel|undefined, tabTicker:number|undefined, tabClaimCooldown=0
function readTabLease(){
 try{
  const raw=localStorage.getItem(TAB_LEASE_KEY)
  if(!raw)return
  const value=JSON.parse(raw) as {id?:unknown;at?:unknown}
  if(typeof value?.id==='string'&&typeof value.at==='number'&&Date.now()-value.at<TAB_LEASE_MS)return {id:value.id,at:value.at}
 }catch{}
}
function writeTabLease(){try{localStorage.setItem(TAB_LEASE_KEY,JSON.stringify({id:tabId,at:Date.now()}))}catch{}}
function dropOwnTabLease(){try{const raw=localStorage.getItem(TAB_LEASE_KEY);if(raw&&JSON.parse(raw)?.id===tabId)localStorage.removeItem(TAB_LEASE_KEY)}catch{}}
function releaseTabLease(){dropOwnTabLease();tabChannel?.postMessage({type:'release',id:tabId})}
function takeLead(){
 if(!snapshot.value.self&&!token&&!cookieSession)return
 ensureTabCoordinator()
 tabLeader=true;tabStandby.value=false
 writeTabLease();tabChannel?.postMessage({type:'claim',id:tabId})
 status.value=''
 connectEvents()
 if(snapshot.value.self&&snapshot.value.voice&&!active.value&&!voicePaused)void connectAudio()
}
function stepDownTab(message=''){
 tabLeader=false;tabStandby.value=Boolean(snapshot.value.self)
 hangup();closeEvents()
 if(snapshot.value.self)status.value=message||'此登录正在另一个标签页使用；点击「在此页继续」或切回本页即可接管'
}
function takeOverTab(){
 if(!snapshot.value.self&&!token&&!cookieSession)return
 ensureTabCoordinator()
 if(tabLeader&&readTabLease()?.id===tabId){
  if(!socket&&(token||cookieSession))connectEvents()
  if(snapshot.value.voice&&!active.value&&!voicePaused)void connectAudio()
  return
 }
 tabLeader=false;takeLead()
}
function maybeClaimTab(){
 if(tabLeader&&!tabStandby.value)return
 if(!snapshot.value.self||document.visibilityState!=='visible'||Date.now()<tabClaimCooldown)return
 const lease=readTabLease()
 if(lease&&lease.id!==tabId)return
 takeLead()
}
function tabTick(){
 if(tabLeader){
  const lease=readTabLease()
  if(lease&&lease.id!==tabId){stepDownTab();return}
  if(snapshot.value.self||token||cookieSession)writeTabLease()
 }else if(tabStandby.value&&document.visibilityState==='visible'&&!readTabLease())maybeClaimTab()
}
function onTabActivate(){
 if(!snapshot.value.self)return
 if(tabStandby.value&&document.visibilityState==='visible')takeOverTab()
 else if(tabLeader){
  if(active.value)try{audio()}catch{}
  if(!socket&&(token||cookieSession))connectEvents()
  if(snapshot.value.voice&&!active.value&&!voicePaused)void connectAudio()
 }
}
function onTabVisibility(){
 if(document.visibilityState!=='visible')return
 if(tabStandby.value&&snapshot.value.self)takeOverTab()
 else if(tabLeader)onTabActivate()
}
function onTabStorage(event:StorageEvent){
 if(event.key!==TAB_LEASE_KEY)return
 if(tabLeader){const lease=readTabLease();if(!lease||lease.id!==tabId)stepDownTab()}
 else if(tabStandby.value&&document.visibilityState==='visible'&&!readTabLease())maybeClaimTab()
}
function ensureTabCoordinator(){
 if(tabCoordStarted)return
 tabCoordStarted=true
 if('BroadcastChannel' in window){
  tabChannel=new BroadcastChannel('quietzone-tabs')
  tabChannel.onmessage=(event:MessageEvent)=>{
   const message=event.data as {type?:string;id?:string}
   if(!message||message.id===tabId||typeof message.id!=='string')return
   if(message.type==='claim'&&tabLeader)stepDownTab()
   else if(message.type==='release'&&tabStandby.value)maybeClaimTab()
  }
 }
 window.addEventListener('focus',onTabActivate)
 document.addEventListener('visibilitychange',onTabVisibility)
 document.addEventListener('pointerdown',onTabActivate,true)
 window.addEventListener('storage',onTabStorage)
 tabTicker=window.setInterval(tabTick,1500)
}
function stopTabCoordinator(){
 if(!tabCoordStarted)return
 tabCoordStarted=false
 if(tabTicker!==undefined){window.clearInterval(tabTicker);tabTicker=undefined}
 if(tabLeader)releaseTabLease()
 tabChannel?.close();tabChannel=undefined
 window.removeEventListener('focus',onTabActivate)
 document.removeEventListener('visibilitychange',onTabVisibility)
 document.removeEventListener('pointerdown',onTabActivate,true)
 window.removeEventListener('storage',onTabStorage)
}
function startTabCoordinator(){
 ensureTabCoordinator()
 if(tabLeader)return
 if(document.visibilityState==='visible')takeOverTab()
 else stepDownTab()
}
async function onPageShow(event:PageTransitionEvent){
 if(!event.persisted)return
 tabStandby.value=true
 try{await refresh()}catch{return}
 if(!snapshot.value.self){tabLeader=false;if(readTabLease()?.id===tabId)dropOwnTabLease();return}
 startTabCoordinator()
}

onMounted(()=>{window.addEventListener('pagehide',exitPage);window.addEventListener('pageshow',onPageShow);void run(async()=>{await refresh();if(snapshot.value.self)startTabCoordinator()})})
onUnmounted(()=>{window.removeEventListener('pagehide',exitPage);window.removeEventListener('pageshow',onPageShow);stopTabCoordinator();hangup()})
function sendChat(image=''){
 const sender=me.value,text=image?'':draft.value.trim()
 if(!sender||(!text&&!image)||sendingChat.value)return
 if(!online.value||socket?.readyState!==WebSocket.OPEN){chatError.value='正在重连，请稍后重试';return}
 chatError.value=''
 sendingChat.value=true
 socket.send(JSON.stringify({channel:sender.channel,epoch:snapshot.value.epoch,text,image}))
}
function transferImage(event:ClipboardEvent|DragEvent){
 const data='clipboardData' in event?event.clipboardData:event.dataTransfer
 if(!data?.files.length)return
 event.preventDefault()
 if(!snapshot.value.images){chatError.value='图片聊天已关闭';return}
 if(data.files.length!==1){chatError.value='请每次发送一张图片';return}
 void sendImage(data.files[0])
}
function sendFile(event:Event){
 const el=event.target as HTMLInputElement
 const file=el.files?.[0];el.value=''
 if(file)void sendImage(file)
}
async function sendImage(file:File){
 if(!online.value||sendingChat.value||!snapshot.value.images)return
 const entry=entryRevision,ws=socket
 sendingChat.value=true
 try{
   const data=await chatImage(file)
   if(entry!==entryRevision||ws!==socket)return
   sendingChat.value=false
   if(snapshot.value.images)sendChat(data)
   else chatError.value='图片聊天已关闭'
 }catch(err){
   if(entry===entryRevision&&ws===socket){
     sendingChat.value=false;chatError.value=err instanceof Error?err.message:'图片处理失败'
   }
 }
}
function toggleImages(){
 return run(async()=>{snapshot.value=await request<Snapshot>('images',{images:!snapshot.value.images})})
}
let room: Room | undefined
const audioState = ref('未连接语音'), active = ref(false)
const players = new Set<HTMLMediaElement>()
const muted=ref(false)
function sendMute(){
 const self=me.value
 if(self&&socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({muted:muted.value,moderation:self.moderation}))
}
function isMuted(m:Member){return m.forced||(m.id===me.value?.id?muted.value:m.muted)}
// The processing graph owns the original track. LiveKit may stop only its clone.
let warmTrack:MediaStreamTrack|undefined,sendTrack:MediaStreamTrack|undefined
const model=ref<Model>(mobile?'off':'dp'),noiseState=ref('')
const useModel=computed(()=>mobile||profile.value.music||profile.value.stereo?'off':model.value)
let processing:AbortController|undefined
const micVolume=ref(100)
const vad=ref(false),threshold=ref(-45),level=ref(-80), transmitting=ref(false)
let port:MessagePort|undefined
const config=()=>({micVolume:micVolume.value,vad:vad.value,threshold:threshold.value})
const gateConfig=()=>({...config(),micVolume:muted.value?0:micVolume.value})
watch([micVolume,vad,threshold,muted],()=>port?.postMessage(gateConfig()),{flush:'sync'})
watch(muted,off=>{
 if(sendTrack)sendTrack.enabled=!off
 if(off)transmitting.value=false
 sendMute()
},{flush:'sync'})
function stopProcessing(){sendTrack?.stop();sendTrack=undefined;warmTrack=undefined;port=undefined;level.value=-80;transmitting.value=false;processing?.abort();processing=undefined;noiseState.value=''}
async function stopMic(r:Room){
 const track=r.localParticipant.getTrackPublication(Track.Source.Microphone)?.track
 track?.stop();stopProcessing()
 if(track)await r.localParticipant.unpublishTrack(track,true)
}
async function publishOutput(r:Room,source:MediaStreamTrack,p:Profile,signal:AbortSignal){
  const track=sendTrack=source.clone()
  track.enabled=!muted.value
  await r.localParticipant.publishTrack(track,{...publishOptions(p),source:Track.Source.Microphone})
  signal.throwIfAborted()
  if(room===r)track.enabled=!muted.value
}
async function publishMic(r:Room){
  const p=profile.value
  const chosen=useModel.value
  if(me.value?.forced){muted.value=true;return}
  if(warmTrack?.readyState==='live'&&processing){
    await publishOutput(r,warmTrack,p,processing.signal)
    return
  }
  stopProcessing()
  const controller=processing=new AbortController()
  const failed=()=>{
    if(processing!==controller)return
    const currentRoom=room
    muted.value=true
    stopDirect?.();stopDirect=undefined
    if(currentRoom)void stopMic(currentRoom).catch(()=>{if(room===currentRoom)hangup()})
    else stopProcessing()
    noiseState.value='音频处理已停止，麦克风已静音'
  }
  if(chosen!=='off')noiseState.value='正在加载 AI 降噪'
  try{
    const mic=chosen==='off'
      ? (await navigator.mediaDevices.getUserMedia({audio:capture.value})).getAudioTracks()[0]
      : await denoise(chosen,capture.value,controller.signal,failed)
    refreshDevices()
    const result=await gate(mic,p.stereo,controller.signal,gateConfig,(db,open)=>{
      level.value=db
      transmitting.value=!muted.value&&open&&(vad.value||db>-50)
    },failed)
    controller.signal.throwIfAborted()
    port=result.port
    warmTrack=result.track
    await publishOutput(r,result.track,p,controller.signal)
    noiseState.value=chosen==='off'?'':'AI 降噪已启用'
  }catch(error){
    if(controller.signal.aborted||room!==r)throw error
    muted.value=true
    await stopMic(r)
    noiseState.value=chosen==='off'?'麦克风启动失败，请检查权限和音频处理支持':'AI 降噪启动失败，麦克风已静音'
  }
}
let closing=Promise.resolve()
const changingMic=ref(false), playbackBlocked=ref(false)
const allowDirect=ref(!mobile), outputVolume=ref(100)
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
 if(Number.isInteger(saved.micVolume)&&saved.micVolume>=0&&saved.micVolume<=200)micVolume.value=saved.micVolume
 vad.value=saved.vad===true
 if(Number.isInteger(saved.threshold)&&saved.threshold>=-80&&saved.threshold<=0)threshold.value=saved.threshold
 allowDirect.value=!mobile&&saved.direct!==false
 if(!mobile&&['off','rn','gt','dp'].includes(saved.model))model.value=saved.model
 echo.value=saved.echo!==false
 gain.value=saved.gain!==false
 suppression.value=saved.suppression!==false
 if(Number.isInteger(saved.volume)&&saved.volume>=0&&saved.volume<=100)outputVolume.value=saved.volume
 theme.value=saved.theme==='light'?'light':'dark'
 announce.value=saved.announce!==false
 if(typeof saved.input==='string')input.value=saved.input
 if(sinkAvailable&&typeof saved.output==='string')output.value=saved.output
}catch{}
const media=navigator.mediaDevices as (MediaDevices & {selectAudioOutput?:()=>Promise<MediaDeviceInfo>})|undefined
const requesting=ref(false),deviceMessage=ref('')
let enumeration=0
function choices(kind:MediaDeviceKind){
 return devices.value.filter(d=>d.kind===kind&&d.deviceId&&d.deviceId!=='default')
}
function defaultLabel(kind:MediaDeviceKind){
 const label=devices.value.find(d=>d.kind===kind&&d.deviceId==='default')?.label
 return label?'系统默认 · '+label:'系统默认'
}
async function listDevices(){
 const version=++enumeration
 if(!media){deviceMessage.value='无法访问音频设备，请使用 HTTPS 或 localhost 并检查浏览器支持。';return}
 try{
   const list=await media.enumerateDevices()
   if(version!==enumeration)return
   devices.value=list
   deviceMessage.value=choices('audioinput').length&&choices('audiooutput').length
     ?'':'浏览器仅提供部分设备。请授权麦克风，或检查站点权限和系统音频设置。'
 }catch{if(version===enumeration)deviceMessage.value='读取设备失败，请检查浏览器权限。'}
}
function refreshDevices(){if(settings.value?.open&&!requesting.value)void listDevices()}
onMounted(()=>media?.addEventListener('devicechange',refreshDevices))
onUnmounted(()=>media?.removeEventListener('devicechange',refreshDevices))
async function authorizeDevices(){
 if(!media||requesting.value)return
 requesting.value=true
 ++enumeration
 let stream:MediaStream|undefined
 try{
   stream=await media.getUserMedia({audio:true})
   await listDevices()
 }catch(e){
   deviceMessage.value=e instanceof DOMException&&e.name==='NotAllowedError'
     ?'麦克风权限被拒绝，请在地址栏的站点设置中允许麦克风。'
     :'无法打开麦克风，请检查系统权限、设备连接和占用情况。'
 }finally{
   stream?.getTracks().forEach(t=>t.stop())
   requesting.value=false
 }
}
async function pickOutput(){
 if(!media?.selectAudioOutput)return
 try{
   const chosen=await media.selectAudioOutput()
   await listDevices()
   if(!choices('audiooutput').some(d=>d.deviceId===chosen.deviceId))devices.value.push(chosen)
   output.value=chosen.deviceId
 }catch{deviceMessage.value='未选择扬声器，请检查音频输出权限。'}
}
function openSettings(){audioError.value='';titleDraft.value=document.title;titleFeedback.value='';settings.value?.showModal();refreshDevices()}
const volumes=ref(new Map<string,number>())
function volume(m:Member){
 const id=m.pref||m.id
 if(!volumes.value.has(id)){
   let v=100
   try{v=Number(localStorage.getItem('quietzone.volume.'+id)??100)}catch{}
   volumes.value.set(id,Number.isInteger(v)&&v>=0&&v<=200?v:100)
 }
 return volumes.value.get(id)!
}
function adjust(m:Member,event:Event){
 const id=m.pref||m.id, value=(event.target as HTMLInputElement).valueAsNumber
 volumes.value.set(id,value)
 try{localStorage.setItem('quietzone.volume.'+id,String(value))}catch{status.value='无法记住成员音量'}
 updateLevels()
}
// A local playback choice belongs to one live member, even when tabs share a preference ID.
const localMutes = ref(new Set<string>())
function toggleLocalMute(m: Member) {
  if (!me.value || m.id === me.value.id) return
  if (!localMutes.value.delete(m.id)) localMutes.value.add(m.id)
  updateLevels()
}
watch(snapshot, state => {
  for (const id of localMutes.value) {
    if (!state.members.some(m => m.id === id)) localMutes.value.delete(id)
  }
})
watch(() => snapshot.value.self, () => localMutes.value.clear(), {flush:'sync'})
const monitors=new Map<HTMLMediaElement,ReturnType<typeof monitor>>()
const speaking=ref(new Set<HTMLMediaElement>())
function talking(m:Member){
 return !isMuted(m)&&m.channel===me.value?.channel&&(m.id===me.value.id?transmitting.value:[...speaking.value].some(p=>p.dataset.peer===m.id))
}
function dispose(player:HTMLMediaElement){monitors.get(player)?.close();monitors.delete(player)}
function updateLevels(){
 for(const [player,tap] of monitors){
   const m=snapshot.value.members.find(m=>m.id===player.dataset.peer)
   tap.volume(!m || m.forced || localMutes.value.has(m.id) ? 0 : outputVolume.value * volume(m) / 10000)
 }
}
watch(snapshot,updateLevels)
async function setOutput(player:HTMLMediaElement){
 if(!monitors.has(player))monitors.set(player,monitor(player,on=>{
   if(on)speaking.value.add(player)
   else speaking.value.delete(player)
 }))
 updateLevels()
 if(sinkAvailable)try{await player.setSinkId(output.value)}catch{audioError.value='播放设备不可用，请选择系统默认设备'}
}
watch([micVolume,vad,threshold,input,output,theme,allowDirect,outputVolume,model,echo,gain,suppression,announce],()=>{
 try{localStorage.setItem(storageKey,JSON.stringify({...config(),direct:allowDirect.value,volume:outputVolume.value,input:input.value,output:output.value,theme:theme.value,model:model.value,echo:echo.value,gain:gain.value,suppression:suppression.value,announce:announce.value}))}catch{audioError.value='浏览器不允许记住设置'}
})
watch([output,outputVolume],()=>document.querySelectorAll<HTMLMediaElement>('audio[data-qz-voice]').forEach(setOutput))
const routes=ref(new Set<string>())
const pendingDirect=new Set<string>()
const directDiagnostics=new Map<string,DirectDiagnostics>()
const directFailures=new Map<string,P2PFailure>()
const sfuDiagnostics=new Map<string,DirectDiagnostics>()
const sfuPrevious=new Map<string,RateState>()
const linkReports=ref<Record<string,LinkReport>>({})
let reportTimer:number|undefined,reportBusy=false
function p2pSkipReason():P2PFailure{
  if(mobile)return {state:'skipped',reason:'mobile'}
  if(me.value?.blocked)return {state:'skipped',reason:'blocked'}
  if(me.value?.forced)return {state:'skipped',reason:'forced'}
  if(!allowDirect.value)return {state:'skipped',reason:'disabled-local'}
  if(!active.value||audioState.value!=='已连接语音')return {state:'skipped',reason:'inactive'}
  return {state:'skipped',reason:'not-attempted'}
}
async function reportVoiceLinks(){
  const self=me.value,generation=token,epoch=snapshot.value.epoch??0
  if(!self||!snapshot.value.voice||reportBusy||!snapshot.value.members.some(member=>member.admin))return
  reportBusy=true
  if(active.value&&room){try{await sampleSfuDiagnostics(room,sfuPrevious,sfuDiagnostics)}catch{}}
  const report:LinkReport={channel:self.channel,epoch,connected:active.value,muted:muted.value,links:{}}
  if(report.connected){
    for(const peer of snapshot.value.members){
      if(peer.id===self.id||peer.channel!==self.channel)continue
      const direct=routes.value.has(peer.id)
      const player=Array.from(direct?document.querySelectorAll<HTMLAudioElement>('audio[data-qz-voice="direct"]'):players)
        .find(p=>p.dataset.peer===peer.id&&!p.muted&&!p.paused)
      if(direct||player||pendingDirect.has(peer.id)){
        const diag=direct?directDiagnostics.get(peer.id):player?sfuDiagnostics.get(peer.id):undefined
        const p2p=!direct&&player&&!pendingDirect.has(peer.id)?directFailures.get(peer.id)??p2pSkipReason():undefined
        report.links[peer.id]={
          route:direct?'p2p':player?'sfu':'',attempt:pendingDirect.has(peer.id)&&!direct,
          receiving:player?speaking.value.has(player)?'sound':player.readyState>=2?'quiet':'waiting':'waiting',
          ...(diag?{diag}:{}),...(p2p?{p2p}:{})
        }
      }
    }
  }
  try{
    const data=await request<Record<string,LinkReport>>('voice-links',{report})
    if(token===generation&&me.value?.admin)linkReports.value=data
  }catch{if(token===generation)linkReports.value={}}
  finally{reportBusy=false}
}
watch(()=>me.value?.id,()=>{linkReports.value={};void reportVoiceLinks()})
onMounted(()=>{reportTimer=window.setInterval(reportVoiceLinks,2000)})
onUnmounted(()=>window.clearInterval(reportTimer))
let stopDirect:(()=>void)|undefined
function syncDirect(){
  stopDirect?.();stopDirect=undefined
  if(!room||!me.value||mobile||me.value.forced||me.value.blocked||!allowDirect.value||audioState.value!=='已连接语音')return
  const track=room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack
  if(track?.readyState==='live'){
    try{stopDirect=startDirect(room,token,me.value.channel,track,routes.value,setOutput,profile.value,dispose,syncPlayback,pendingDirect,directDiagnostics,directFailures)}catch{/* SFU remains subscribed */}
  }
}
watch([allowDirect,()=>me.value?.blocked],syncDirect)
function policy(m:Member){return run(async()=>{
 snapshot.value=await request<Snapshot>('direct-policy',{member:m.id,action:m.blocked?'allow':'block'})
})}
function moderate(m:Member){return run(async()=>{
 const self=snapshot.value.self
 if(!me.value?.admin||m.id===self)return
 const result=await request<Snapshot>('moderate',{member:m.id,action:m.forced?'release':'mute'})
 // The action acknowledges a peer only. Never replace local capture state from it.
 if(snapshot.value.self!==self||result.self!==self)return
 const peer=result.members.find(p=>p.id===m.id)
 const row=snapshot.value.members.find(p=>p.id===m.id)
 if(!peer||!row||peer.moderation<row.moderation)return
 row.forced=peer.forced
 row.moderation=peer.moderation
 updateLevels()
})}
function syncPlayback(peer:string){
  for(const player of players){
    if(player.dataset.peer!==peer)continue
    player.muted=routes.value.has(peer)
    if(player.muted)player.pause()
    else void player.play().catch(()=>{if(players.has(player)&&!player.muted)playbackBlocked.value=true})
  }
}
async function resumePlayback(){
 audio()
 const r=room
 if(!r)return
 const results=await Promise.allSettled([...players].filter(player=>!player.muted).map(player=>player.play()))
 if(room===r)playbackBlocked.value=results.some(result=>result.status==='rejected')
}
function hangup(keepProcessing=false) {
  clearVoiceRetry()
  playbackBlocked.value=false
  if(!keepProcessing||warmTrack?.readyState!=='live')stopProcessing()
  else {sendTrack?.stop();sendTrack=undefined}
  stopDirect?.();stopDirect=undefined
  directDiagnostics.clear();directFailures.clear();sfuDiagnostics.clear();sfuPrevious.clear()
  const previous = room
  room = undefined
  active.value = false
  audioState.value = '未连接语音'
  for (const player of players) { dispose(player);player.pause(); player.srcObject = null; player.remove() }
  players.clear()
  if (previous) {
    for(const pub of previous.localParticipant.audioTrackPublications.values()) pub.track?.stop()
    const pending = previous.disconnect()
    closing=Promise.all([closing,pending]).then(()=>{}).catch(()=>{audioState.value='断开旧语音失败'})
  }
}
function clearVoiceRetry(){ if(voiceRetry!==undefined){window.clearTimeout(voiceRetry);voiceRetry=undefined} }
function disconnectVoice(){ voicePaused = true; voiceNotice.value=''; clearVoiceRetry(); hangup() }
async function connectAudio() {
  const channel = me.value?.channel
  if (!channel || room || tabStandby.value) return
  clearVoiceRetry(); voicePaused = false
  try{audio()}catch{audioState.value='浏览器无法启动音频';return}
  const next = room = new Room({audioCaptureDefaults:capture.value})
  active.value = true
  audioState.value = '正在连接语音'
  const attached = new Map<object,HTMLMediaElement>()
  next.on(RoomEvent.TrackSubscribed, (track,pub,participant) => {
    const peer=participant.identity.split('-')[0]
    if (room !== next || track.kind !== Track.Kind.Audio) return
    if(attached.has(track))return
    const player = track.attach()
    player.dataset.qzVoice='true'
    player.dataset.peer=peer
    void setOutput(player)
    attached.set(track,player)
    players.add(player)
    document.body.append(player)
    pub.setEnabled(!routes.value.has(peer))
    syncPlayback(peer)
  })
  next.on(RoomEvent.TrackUnsubscribed, track => {
    const player=attached.get(track)
    attached.delete(track)
    if(player && room===next && players.delete(player)){
      dispose(player);track.detach(player)
      player.pause(); player.srcObject=null; player.remove()
    }
  })
  next.on(RoomEvent.Disconnected, async () => {
    if(room!==next)return
    try{const fresh=await request<Snapshot>('tree');if(room===next&&(fresh.members.find(m=>m.id===fresh.self)?.channel!==channel||fresh.members.find(m=>m.id===fresh.self)?.moderation!==me.value?.moderation))snapshot.value=fresh}
    catch{/* fall through to disconnect */}
    if(room===next){
      hangup()
      if(!voicePaused)voiceRetry=window.setTimeout(()=>{voiceRetry=undefined;if(!room&&tabLeader&&!tabStandby.value&&snapshot.value.self&&snapshot.value.voice&&!voicePaused)void connectAudio()},1500)
    }
  })
  try {
    await closing
    if(room!==next || audioState.value==='断开旧语音失败') { if(room===next)hangup(); return }
    const grant = await request<{url:string;token:string}>('voice',{channel})
    if(room!==next) return
    await next.connect(location.origin.replace(/^http/,'ws'),grant.token)
    if(room!==next) { await next.disconnect(); return }
    if(!me.value?.forced&&(!muted.value||warmTrack)) await publishMic(next)
    if(room!==next) { await next.disconnect(); return }
    audioState.value='已连接语音'
    syncDirect()
  } catch {
    if(room===next) { hangup(); audioState.value='语音连接失败，请检查服务与麦克风权限' }
  }
}
// Only a change in our own session can impose a mute. Hold it across release
// even if both transitions happened between two roster updates.
watch(()=>[me.value?.id,me.value?.moderation,me.value?.forced] as const,
 ([id,revision,forced],[previous,prior])=>{
   if(id!==previous){muted.value=!!forced;voiceNotice.value=''}
   else if(forced||(revision??0)>(prior??0)){
     muted.value=true
     voiceNotice.value=forced?'':'管理员已解除闭麦，请点击「取消静音」恢复发言'
   }
 },{flush:'sync'})
// Entering a channel starts voice. A roster refresh or settings edit must
// never undo an explicit disconnect in the same channel.
watch([
  ()=>me.value?.id,
  ()=>me.value?.channel,
  ()=>JSON.stringify([current.value?.audio,useModel.value,capture.value]),
  ()=>me.value?.moderation
],([id,channel,settings,revision],[oldId,oldChannel,oldSettings,oldRevision])=>{
  const entered=id!==oldId||channel!==oldChannel
  const follow=(entered||active.value)&&channel&&snapshot.value.voice&&!tabStandby.value
  const moderationOnly=!!follow&&!entered&&settings===oldSettings&&revision!==oldRevision
  if(moderationOnly)muted.value=true
  hangup(moderationOnly)
  if (follow) void connectAudio()
}, {flush:'sync'})
function exitPage(){
 if(tabLeader){releaseTabLease();tabLeader=false;tabStandby.value=Boolean(snapshot.value.self)}
 hangup()
 closeEvents()
 // Keep the session and cookie on pagehide so reload/bfcache restoration can
 // take this tab back; explicit 退出 still revokes and clears them.
}
const menu=ref<{x:number;y:number}|null>(null)
const focusChannel=computed(()=>node.value??current.value)
const displayChannel=computed(()=>view.value==='chat'?current.value:snapshot.value.channels.find(c=>c.id===target.value?.channel)??focusChannel.value)
watch(()=>me.value?.channel,()=>{view.value='chat';channelDrawer.value=false})
watch(()=>me.value?.admin,admin=>{if(!admin&&view.value==='links')view.value='chat'})
watch(channelDrawer,open=>{if(open)void nextTickFocus()})
async function nextTickFocus(){await nextTick();document.querySelector<HTMLButtonElement>('aside .drawer-close')?.focus()}
function trapDrawer(e:KeyboardEvent){
 if(!channelDrawer.value||!window.matchMedia('(max-width:720px)').matches)return
 const buttons=Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('button:not(:disabled),[tabindex="0"]')).filter(b=>b.getClientRects().length)
 const first=buttons[0],last=buttons[buttons.length-1]
 if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}
 else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}
}
async function showChat(){view.value='chat';await nextTick();if(chatLog.value)chatLog.value.scrollTop=chatLog.value.scrollHeight}
function closeDrawer(){channelDrawer.value=false;document.querySelector<HTMLButtonElement>('.open-channels')?.focus()}
onMounted(()=>window.addEventListener('keydown',closeDrawerOnEscape))
onUnmounted(()=>window.removeEventListener('keydown',closeDrawerOnEscape))
function closeDrawerOnEscape(e:KeyboardEvent){if(e.key==='Escape'&&channelDrawer.value)closeDrawer()}
const drag=ref(0), anchor=ref(-1), zone=ref('')
const draggedMember=ref('')
let expandTimer:number|undefined
function select(id:number){closeTools();editing.value=id;menu.value=null;view.value='members'}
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
function pick(m:Member){closeTools();selected.value=m.id;destination.value=m.channel;menu.value=null;view.value='members';channelDrawer.value=false}
async function toggleMic(){
  const r=room
  if(!r||changingMic.value||me.value?.forced)return
  changingMic.value=true
  try{
    if(!muted.value){muted.value=true;return}
    if(sendTrack?.readyState!=='live'){
      // First use after a hard disconnect or audio-setting change: stay silent
      // until the processed track has been published with current permissions.
      await publishMic(r)
      if(room!==r||me.value?.forced||!sendTrack)return
      syncDirect()
    }
    muted.value=false;voiceNotice.value=''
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
 <header class="top"><button class="open-channels icon-button" aria-label="打开频道列表" :aria-expanded="channelDrawer" @click="channelDrawer=true"><Menu/></button><div class="brand"><span class="mark"><AudioLines :size="21"/></span>QuietZone</div><span class="top-account">{{me?.name || '未加入'}} {{me?.admin?' · 管理员':''}}</span><button class="theme-button icon-button" :aria-label="theme==='dark'?'切换浅色主题':'切换深色主题'" @click="theme=theme==='dark'?'light':'dark'"><Sun v-if="theme==='dark'"/><Moon v-else/></button><button @click="openSettings"><Settings2/>设置</button></header>
 <dialog ref="accessDialog" class="preferences" aria-labelledby="access-title" @close="accessPassword='';accessTarget=undefined" @cancel="busy && $event.preventDefault()">
  <form v-if="accessTarget" @submit.prevent="submitAccess">
   <h2 id="access-title">频道密码 · {{accessTarget.name}}</h2>
   <label v-if="accessMode!=='enter'">访问方式
    <select v-model="accessMode">
     <option value="set">设置或更换独立密码</option>
     <option v-if="accessTarget.parent" value="inherit">继承父频道密码</option>
     <option value="clear">独立且无密码</option>
    </select>
   </label>
   <label v-if="accessMode==='set'||accessMode==='enter'">{{accessMode==='enter'?'输入频道密码':'新频道密码'}}
    <input v-model="accessPassword" type="password" required autofocus :autocomplete="accessMode==='enter'?'current-password':'new-password'">
   </label>
   <label v-if="accessMode==='enter'"><input type="checkbox" v-model="rememberAccess">在此浏览器记住 180 天</label>
   <p v-else class="hint">保存会清除原独立密码和对应授权。已在频道内的成员可继续通话。</p>
   <p v-if="accessError" role="alert">{{accessError}}</p>
   <button type="button" :disabled="busy" @click="accessDialog?.close()">取消</button>
   <button class="primary" :disabled="busy">{{accessMode==='enter'?'确认进入':'保存密码设置'}}</button>
  </form>
 </dialog>
 <dialog ref="settings" class="preferences" aria-labelledby="settings-title">
  <div class="section-heading"><h2 id="settings-title">设置</h2><button @click="settings?.close()">完成</button></div>
 <section v-if="me?.admin">
  <h3>网页标签标题</h3>
  <form @submit.prevent="saveTitle">
   <label>标题 <input v-model="titleDraft" maxlength="160" :placeholder="defaultTitle"></label>
   <button :disabled="busy">保存标题</button>
   <span role="status">{{titleFeedback}}</span>
  </form>
 </section>
  <fieldset><legend>语音设备</legend>
   <label>麦克风<select v-model="input"><option value="">{{defaultLabel('audioinput')}}</option><option v-if="input&&!choices('audioinput').some(d=>d.deviceId===input)" :value="input" disabled>已保存设备不可见</option><option v-for="(d,i) in choices('audioinput')" :key="d.deviceId" :value="d.deviceId">{{d.label||`麦克风 ${i+1}`}}</option></select></label>
   <label>麦克风音量 {{micVolume}}%<input type="range" min="0" max="200" v-model.number="micVolume"></label>
   <small v-if="micVolume===0">当前不传出声音。要停止采集，请点击「断开语音」。</small>
   <small v-else-if="micVolume>100">放大可能产生失真，也会影响语音检测。</small>
   <label>扬声器<select v-model="output" :disabled="!sinkAvailable"><option value="">{{defaultLabel('audiooutput')}}</option><option v-if="output&&!choices('audiooutput').some(d=>d.deviceId===output)" :value="output" disabled>已保存设备不可见</option><option v-for="(d,i) in choices('audiooutput')" :key="d.deviceId" :value="d.deviceId">{{d.label||`扬声器 ${i+1}`}}</option></select></label>
   <label>播放音量 {{outputVolume}}%<input type="range" min="0" max="100" v-model.number="outputVolume"></label>
   <button type="button" :disabled="!media||requesting" @click="authorizeDevices">{{requesting?'正在读取…':'授权麦克风并刷新设备'}}</button>
   <button v-if="sinkAvailable&&media?.selectAudioOutput" type="button" @click="pickOutput">选择其他扬声器</button>
   <p class="hint">授权时短暂打开麦克风，读取设备后立即释放，不发送声音。</p>
   <p v-if="!sinkAvailable" class="hint">该浏览器不支持切换扬声器，请在系统中选择输出设备。</p>
   <p v-if="deviceMessage" role="status">{{deviceMessage}}</p>
  </fieldset>
  <fieldset><legend>发言模式</legend>
   <label>发言方式<select v-model="vad"><option :value="false">自由麦</option><option :value="true">语音检测</option></select></label>
   <div class="meter" :style="{'--level':(level+80)*1.25+'%'}">
    <input v-if="vad" type="range" aria-label="触发阈值" min="-80" max="0" v-model.number="threshold">
   </div>
   <small>{{me?.forced?'管理员已闭麦':!active||muted?'连接语音并开麦后显示电平':level+' dBFS'}} · {{vad?'触发阈值 '+threshold+' dBFS':'持续发送'}}</small>
   <p v-if="vad" class="hint">拖动滑块到环境噪声上方。低于阈值 5 dB 持续 300 毫秒后停止发声。</p>
  </fieldset>
  <fieldset><legend>麦克风处理</legend>
   <label>AI 降噪<select v-model="model" :disabled="mobile||profile.music||profile.stereo"><option value="off">关闭</option><option value="rn">RNNoise</option><option value="gt">GTCRN</option><option value="dp">DPDFNet</option></select></label>
   <small v-if="me?.forced">管理员已将你闭麦，解除后请手动开麦。</small>
   <small v-else-if="muted&&active">静音时可能仍在采集麦克风。要停止采集，请点击「断开语音」。</small>
   <label><input type="checkbox" v-model="echo" :disabled="profile.music"> 回声消除</label>
   <label><input type="checkbox" v-model="gain" :disabled="profile.music"> 自动增益</label>
   <label><input type="checkbox" :checked="capture.noiseSuppression" @change="suppression=!suppression" :disabled="profile.music||useModel!=='off'"> 浏览器降噪</label>
  </fieldset>
  <fieldset><legend>频道聊天</legend>
   <label>本页消息上限<select v-model.number="limit"><option v-for="n in [10,25,50,100,200]" :key="n" :value="n">{{n}} 条</option></select></label>
   <small>仅本页内存保留。换频道、退出或刷新会清空，图片较多时会提前移除旧消息。</small>
   <label v-if="me?.admin"><input type="checkbox" :checked="snapshot.images" :disabled="busy||!online" @change="toggleImages"> 允许全服图片聊天</label>
  </fieldset>
  <fieldset><legend>连接方式</legend>
   <p v-if="mobile||profile.music||profile.stereo" class="hint">{{mobile?'移动端不加载模型':profile.music?'音乐模式不启用 AI 降噪':'双声道不启用 AI 降噪'}}</p>
   <label><input type="checkbox" v-model="allowDirect" :disabled="mobile||me?.blocked"> 允许 P2P 直连</label>
   <p class="hint">{{mobile?'移动端仅通过服务器转发。':me?.blocked?'管理员已禁止你直连。':'双方开启后优先直连，可能向对方暴露公网 IP。直连失败时由服务器转发。'}}</p>
   <p>{{active?`直连 ${routes.size} 人 · 保留 SFU 连接`:'未连接语音'}}</p>
  </fieldset>
  <fieldset><legend>成员提示音</legend>
   <label><input type="checkbox" v-model="announce"> 成员进出时语音播报</label>
   <small>使用浏览器中文语音，仅播报当前频道内其他成员的进入和离开。</small>
  </fieldset>
  <label>外观<select v-model="theme"><option value="dark">深色</option><option value="light">浅色</option></select></label>
  <p role="alert">{{audioError}}</p><small>设置即时生效，保存在此浏览器。</small>
 </dialog>
 <div class="panes">
 <button v-if="channelDrawer" class="drawer-backdrop" aria-label="关闭频道列表" @click="closeDrawer"/>
 <aside :class="{'drawer-open':channelDrawer}" @scroll="dismiss" @keydown.tab="trapDrawer">
 <button class="drawer-close icon-button" aria-label="关闭频道列表" @click="closeDrawer"><X/></button>
 <div class="section-heading"><h2>频道</h2><span class="tag">{{snapshot.members.length}} / {{snapshot.maxUsers??'…'}}</span><button v-if="me?.admin" @click="edit('create',0)"><Plus/>新增频道</button></div>
 <div v-for="{channel:c,level,children} in rows" :key="c.id" class="branch" :style="{paddingLeft:Math.min(level*16,96)+'px'}">
 <div class="line" :class="[anchor===c.id?zone:'',{chosen:!target&&focusChannel?.id===c.id}]" @dragover="over($event,c.id)" @dragleave="depart($event,c.id)" @drop.prevent="drop($event,c.id)" @contextmenu.prevent="select(c.id);popup($event)">
 <button v-if="children" class="disclose" :aria-expanded="!collapsed.has(c.id)" :aria-label="'展开或折叠 '+c.name" @click="collapsed.has(c.id)?collapsed.delete(c.id):collapsed.add(c.id)"><ChevronRight v-if="collapsed.has(c.id)"/><ChevronDown v-else/></button><span v-else class="space"></span>
 <button class="tree-name" :draggable="!!me?.admin" @dragstart="drag=c.id;$event.dataTransfer?.setData('text/plain',String(c.id))" @dragend="resetDrag" @click="select(c.id)" @dblclick="change(c.id)" @keydown.enter.prevent="change(c.id)"><Lock v-if="c.locked" aria-label="密码保护"/><Headphones v-else/>{{c.name}}</button>
 <button v-if="me?.admin" :title="'管理 '+c.name" @click="select(c.id)"><Settings2/></button></div>
 <button v-for="m in snapshot.members.filter(m=>m.channel===c.id)" :key="m.id" class="tree-member" :class="{chosen:selected===m.id}" :draggable="canDragMember(m)" @dragstart="startMemberDrag($event,m)" @dragend="resetDrag" @click="pick(m)" @contextmenu.prevent="pick(m);popup($event)"><VolumeX v-if="localMutes.has(m.id)" aria-label="已在本地静音"/><MicOff v-if="isMuted(m)" :class="m.forced?'locked':'soft-muted'" :aria-label="m.forced?'管理员已闭麦':'已静音'"><title>{{m.forced?'管理员已闭麦':'已静音'}}</title></MicOff><span v-else class="lamp" :class="{talking:talking(m)}" :title="talking(m)?'正在发言':'无声音输入'"/><MemberAvatar :name="m.name"/>{{m.name}}<small v-if="m.id===me?.id">你</small></button>
 </div>
 <div v-if="drag" class="rootzone" :class="{inside:anchor===0}" @dragover="over($event,0)" @drop.prevent="drop($event,0)">移到顶级</div>
 </aside>
 <section class="details" :class="{'chat-view':view==='chat'&&!!me}" @scroll="dismiss">
 <div v-if="me&&displayChannel" class="channel-hero">
  <ChannelLandscape/>
  <small class="hero-kicker">{{displayChannel.id===me.channel?'当前频道':'频道预览'}}</small>
  <h1 v-if="view!=='members'||!target">{{displayChannel.name}}</h1><div v-else class="hero-name">{{displayChannel.name}}</div>
  <p><Users/> {{snapshot.members.filter(m=>m.channel===displayChannel?.id).length}} 人在线 · Opus {{displayChannel.audio.kbps}} kbps</p>
  <button v-if="me.admin" class="hero-quality" @click="editor?.open(displayChannel)"><Settings2/>频道音质</button>
 </div>
 <nav v-if="me" class="view-tabs" aria-label="频道视图">
  <button :aria-pressed="view==='chat'" @click="showChat"><MessageSquare/>频道聊天</button>
  <button :aria-pressed="view==='members'" @click="view='members'"><Users/>成员</button>
  <button v-if="me.admin&&snapshot.voice" :aria-pressed="view==='links'" @click="view='links'"><Network/>语音连接</button>
 </nav>
 <div class="member-details" v-show="!me||view==='members'">
 <template v-if="!me"><h1>连接服务器</h1><form @submit.prevent="join"><label>昵称<input v-model="nickname" maxlength="24" required placeholder="请输入昵称"></label><label>服务器或管理员口令（未设置可留空）<input type="password" v-model="password"></label><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" v-model="rememberLogin" style="width:auto">在此浏览器保持登录 30 天</label><small v-if="snapshot.voice">加入后自动连接语音，首次使用请允许麦克风权限。</small><button class="primary" :disabled="busy||!validNickname">加入</button></form></template>
 <template v-else-if="target"><span class="label">成员详情</span><h1>{{target.name}}</h1><p>{{target.admin?'管理员':'访客'}} · {{snapshot.channels.find(c=>c.id===target?.channel)?.name}}</p>
 <p v-if="target.id!==me.id&&target.channel===me.channel&&active">{{routes.has(target.id)?'P2P 直连':'SFU 优先或等待音轨'}}</p>
 <button v-if="me && target.id!==me.id" @click="toggleLocalMute(target)"><Volume2 v-if="localMutes.has(target.id)"/><VolumeX v-else/>{{localMutes.has(target.id)?'取消本地静音':'本地静音'}}</button>
 <label v-if="target.id!==me.id" class="peer-volume">成员音量 {{volume(target)}}%<input type="range" min="0" max="200" :disabled="localMutes.has(target.id)" :value="volume(target)" @input="adjust(target,$event)"></label>
 <button v-if="me.admin&&target.id!==me.id" @click="moderate(target)">{{target.forced?'解除闭麦':'强制闭麦'}}</button>
 <button v-if="me.admin&&target.id!==me.id" @click="policy(target)">{{target.blocked?'允许直连':'禁止直连'}}</button>
 <form v-if="me.admin&&target.id!==me.id" @submit.prevent="move"><label>目标频道<select v-model="destination"><option v-for="r in rows" :key="r.channel.id" :value="r.channel.id">{{r.channel.name}}</option></select></label><button :disabled="destination===target.channel">移动</button></form></template>
 <template v-else-if="focusChannel"><span class="label">频道详情 · {{snapshot.channels.find(c=>c.id===focusChannel?.parent)?.name??'顶级'}}</span>
 <p class="hint">Opus · {{focusChannel.audio.level?`第 ${focusChannel.audio.level} 档`:'自定义'}} · {{focusChannel.audio.kbps}} kbps · {{focusChannel.audio.music?'音乐':'语音'}} · {{focusChannel.audio.stereo?'双声道':'单声道'}}{{focusChannel.inherit?' · 跟随父频道':''}}</p>

 <button v-if="focusChannel.id!==me.channel" class="primary" @click="change(focusChannel.id)"><Headphones/>进入频道</button>
 <button v-if="me.admin&&node&&node.id!==1" @click="openAccess(node)"><Lock/>频道密码</button>
 <div v-if="me.admin&&node" class="tools"><button title="新增子频道" @click="edit('create',node.id)"><Plus/>新增子频道</button><button title="重命名" @click="edit('rename',node.id)"><Pencil/>重命名</button><button title="上移" :disabled="siblings[0]?.id===node.id" @click="edit('up',node.id)"><ArrowUp/>上移</button><button title="下移" :disabled="siblings.at(-1)?.id===node.id" @click="edit('down',node.id)"><ArrowDown/>下移</button><button title="删除频道" class="leave" :disabled="node.id===1" @click="edit('delete',node.id)"><Trash2/>删除频道</button></div>
 <h2>频道成员 · {{snapshot.members.filter(m=>m.channel===focusChannel?.id).length}}</h2><button v-for="m in snapshot.members.filter(m=>m.channel===focusChannel?.id)" :key="m.id" @click="pick(m)" @contextmenu.prevent="pick(m);popup($event)"><VolumeX v-if="localMutes.has(m.id)" aria-label="已在本地静音"/><MicOff v-if="isMuted(m)" :class="m.forced?'locked':'soft-muted'" :aria-label="m.forced?'管理员已闭麦':'已静音'"><title>{{m.forced?'管理员已闭麦':'已静音'}}</title></MicOff><span v-else class="lamp" :class="{talking:talking(m)}" :title="talking(m)?'正在发言':'无声音输入'"/>{{m.name}}</button></template>
 </div><p v-if="editError||status" role="alert">{{editError||status}}</p>
 <VoiceLinks v-if="me?.admin&&snapshot.voice&&view==='links'&&(target||focusChannel||current)"
   :key="target?.channel??focusChannel?.id??current?.id" :focus="target?.id"
   :members="snapshot.members.filter(m=>m.channel===(target?.channel??focusChannel?.id??current?.id))"
   :reports="linkReports" :name="snapshot.channels.find(c=>c.id===(target?.channel??focusChannel?.id??current?.id))?.name??''"/>
 <section v-if="current" v-show="view==='chat'" class="channel-chat" @paste="transferImage" @dragover.prevent @drop="transferImage" aria-labelledby="channel-chat-heading">
 <h2 id="channel-chat-heading" class="sr-only">频道聊天 · {{current.name}}</h2>
 <p v-if="!online" role="status">{{me&&tabStandby ? '此登录正在另一个标签页使用；点击页脚「在此页继续」或切回本页即可接管。' : '正在重连实时服务，离线消息不会补发。若持续失败，请检查 /api/events 反向代理。'}}</p>
 <dialog ref="preview" class="preview" @click="preview?.close()" @close="picture=''"><img v-if="picture" :src="'data:image/jpeg;base64,'+picture" alt="图片预览"><button>关闭</button></dialog>
 <div ref="chatLog" class="chat-log" role="log" aria-label="频道消息">
 <p v-if="!chatMessages.length" class="hint">暂无消息</p>
 <article v-for="msg in chatMessages" :key="msg.id" class="chat-message"><MemberAvatar :name="msg.name"/><div class="message-content">
 <div><b>{{msg.name}}</b> <time :datetime="msg.at">{{formatChatTime.format(new Date(msg.at))}}</time></div>
 <button class="photo" v-if="msg.image" @click="picture=msg.image;preview?.showModal()"><img :src="'data:image/jpeg;base64,'+msg.image" :alt="msg.name+' 发送的图片'"></button>
 <p v-else>{{msg.text}}</p></div>
 </article>
 </div>
 <form @submit.prevent="sendChat()">
 <template v-if="snapshot.images">
 <input hidden ref="filePicker" type="file" accept="image/jpeg,image/png,image/webp" @change="sendFile">
 <button type="button" title="发送图片" aria-label="发送图片" :disabled="!online||sendingChat" @click="filePicker?.click()"><ImagePlus/></button>
 </template>
 <input v-model="draft" aria-label="频道消息" :placeholder="snapshot.images?'输入消息，可粘贴或拖入图片':'输入消息'" maxlength="500" autocomplete="off" :readonly="sendingChat">
 <button class="primary" :disabled="!online||!draft.trim()||sendingChat"><Send/>发送</button>
 </form>
 <p v-if="chatError" role="alert">{{chatError}}</p>
 </section>
 </section></div>
 <footer><span class="connection-icon" :class="{connected:audioState==='已连接语音'}"><AudioLines/></span><div class="footer-state"><strong>{{current?.name||'未加入'}}</strong><div class="hint">{{me&&tabStandby?'此页待命（另一个标签页使用中）':snapshot.voice?audioState:'语音服务未启用'}}<span v-if="voiceNotice"> · {{voiceNotice}}</span><span v-if="noiseState"> · {{noiseState}}</span></div></div>
 <button v-if="active" class="footer-model" @click="openSettings"><Sparkles/>{{{off:'AI 关闭',rn:'RNNoise',gt:'GTCRN',dp:'DPDFNet'}[useModel]}}</button>
 <button class="footer-volume" @click="openSettings" aria-label="调节播放音量"><Volume2/>{{outputVolume}}%</button>
 <button v-if="me&&tabStandby" class="primary" @click="takeOverTab">在此页继续</button>
 <button v-if="active&&playbackBlocked" @click="resumePlayback"><Volume2/>启用播放</button>
 <button v-if="active" :disabled="me?.forced||changingMic||audioState!=='已连接语音'" @click="toggleMic"><MicOff v-if="muted"/><Mic v-else/>{{me?.forced?'管理员已闭麦':muted?'取消静音':'静音'}}</button>
 <button class="voice-disconnect" :disabled="!me||!snapshot.voice||tabStandby" @click="active?disconnectVoice():connectAudio()"><PhoneOff v-if="active"/><Headphones v-else/>{{active?'断开语音':'连接语音'}}</button><button v-if="me" class="leave" @click="leave">退出</button></footer>
 <div v-if="menu" class="popup" :style="{left:menu.x+'px',top:menu.y+'px'}">
 <template v-if="target"><button v-if="me && target.id!==me.id" @click="toggleLocalMute(target)"><Volume2 v-if="localMutes.has(target.id)"/><VolumeX v-else/>{{localMutes.has(target.id)?'取消本地静音':'本地静音'}}</button><button @click="change(target.channel)"><Headphones/>进入所在频道</button><button v-if="me?.admin&&target.id!==me.id" @click="moveHere(target.id)">移到我的频道</button></template>
 <template v-else-if="node"><button v-if="me" @click="change(node.id)"><Headphones/>进入频道</button><template v-if="me?.admin"><button v-if="node.id!==1" @click="openAccess(node)">频道密码</button><button @click="editor?.open(node)">频道音质</button><button @click="edit('create',node.id)"><Plus/>新增子频道</button><button @click="edit('rename',node.id)"><Pencil/>重命名</button><button @click="edit('up',node.id)"><ArrowUp/>上移</button><button @click="edit('down',node.id)"><ArrowDown/>下移</button><button v-if="node.parent" @click="place('root',node.id,0)">移到顶级</button><button class="leave" :disabled="node.id===1" @click="edit('delete',node.id)"><Trash2/>删除频道</button></template></template></div>
</div></template>
<style>
.lamp{display:inline-block;width:11px;height:11px;flex:none;border-radius:50%;background:#8292ab66;border:1px solid #8292ab}
.lamp.talking{background:#43df97;border-color:#98ffd0;box-shadow:0 0 8px #43df9799}
.locked{color:#ed6573}
.peer-volume{display:flex;gap:12px;align-items:center;margin:16px 0;flex-wrap:wrap}
.peer-volume input{accent-color:var(--accent)}
.meter{position:relative;height:26px;margin:12px 0 6px;background:var(--line);border-radius:6px}
.meter:before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#22b978 60%,#e4bd46 85%,#eb5757);clip-path:inset(0 calc(100% - var(--level)) 0 0);border-radius:6px}
.preferences .meter input[type=range]{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;appearance:none;background:transparent;border:0;cursor:ew-resize}
.meter input::-webkit-slider-thumb{appearance:none;width:7px;height:30px;border:1px solid #152034;background:white;border-radius:4px;box-shadow:0 0 4px #0007}
.meter input::-moz-range-thumb{width:7px;height:30px;background:white;border:1px solid #152034}

.soft-muted{color:var(--muted,#98a5ba)}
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
.desk .channel-chat .photo{padding:0;height:auto;max-width:100%;overflow:hidden}
.photo img{display:block;max-width:min(280px,100%);max-height:200px;object-fit:contain}
.preview{background:var(--panel);color:var(--fg);border:none;border-radius:10px}
.preview::backdrop{background:#000b}.preview img{display:block;max-width:85vw;max-height:78dvh}
.channel-chat input[type=file]{display:none}
.channel-chat input[aria-label]{flex:1}
.desk .channel-chat form{display:flex;gap:8px;margin-top:8px}
.channel-chat input{min-width:0}.channel-chat button{white-space:nowrap}
</style>
<style src="./refresh.css"></style>
