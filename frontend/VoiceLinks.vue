<script lang="ts">
export type Direction={route:''|'p2p'|'sfu';attempt:boolean;receiving:'sound'|'quiet'|'waiting'}
export type LinkReport={channel:number;epoch:number;connected:boolean;muted:boolean;links:Record<string,Direction>}
</script>
<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watch} from 'vue'
const props=defineProps<{name:string;focus?:string;members:{id:string;name:string;channel:number;forced:boolean}[];reports:Record<string,LinkReport>}>()
const all=ref(false),picked=ref(''),pair=ref(''),chart=ref<HTMLElement>()
let observer:ResizeObserver|undefined
const size=ref({width:1,height:1})
const now=ref(Date.now())
let timer:number
onMounted(()=>{
 observer=new ResizeObserver(([entry])=>{size.value={width:entry.contentRect.width,height:entry.contentRect.height}})
 if(chart.value)observer.observe(chart.value)
 timer=window.setInterval(()=>{now.value=Date.now()},1000)
})
onUnmounted(()=>{observer?.disconnect();window.clearInterval(timer)})
watch(()=>props.focus,id=>{picked.value=id??'';pair.value=''},{immediate:true})
const nodes=computed(()=>{
 const members=props.members.slice().sort((a,b)=>a.id.localeCompare(b.id))
 return members.map((m,i)=>{
  const angle=i*2*Math.PI/members.length-Math.PI/2
  const report=props.reports[m.id]?.channel===m.channel?props.reports[m.id]:undefined
  return {...m,report,x:size.value.width*(members.length===1?.5:.5+.36*Math.cos(angle)),y:size.value.height*(members.length===1?.5:.5+.37*Math.sin(angle))}
 })
})
const connected=computed(()=>nodes.value.filter(n=>n.report?.connected).length)
const pairs=computed(()=>nodes.value.flatMap((a,i)=>nodes.value.slice(i+1).flatMap(b=>{
 if(!a.report?.connected||!b.report?.connected)return []
 const ab=a.report.links[b.id],ba=b.report.links[a.id]
 const mode=ab?.route==='p2p'&&ba?.route==='p2p'?'p2p':ab?.route==='p2p'||ba?.route==='p2p'?'mixed':ab?.attempt||ba?.attempt?'trying':ab?.route==='sfu'||ba?.route==='sfu'?'sfu':'waiting'
 return [{a,b,ab,ba,mode,id:a.id+':'+b.id}]
})))
const fallbacks=ref<Record<string,number>>({})
watch(pairs,(current,previous)=>{
 const next:Record<string,number>={}
 for(const p of current){
  const old=previous.find(item=>item.id===p.id)?.mode
  if(p.mode==='sfu'&&(old==='p2p'||old==='mixed'))next[p.id]=Date.now()+5000
  else if(p.mode==='sfu'&&fallbacks.value[p.id]>Date.now())next[p.id]=fallbacks.value[p.id]
 }
 fallbacks.value=next
})
const shown=computed(()=>pairs.value.filter(p=>['p2p','trying','mixed'].includes(p.mode)||all.value||pair.value===p.id||fallbacks.value[p.id]>now.value||picked.value===p.a.id||picked.value===p.b.id))
const detail=computed(()=>pairs.value.find(p=>p.id===pair.value))
const member=computed(()=>nodes.value.find(n=>n.id===picked.value))
function chooseMember(id:string){picked.value=picked.value===id?'':id;pair.value=''}
function label(p:(typeof pairs.value)[number]){
 if(p.mode==='p2p')return 'P2P 直连'
 if(p.mode==='mixed')return '路径切换中'
 if(p.mode==='trying')return '尝试直连'
 if(p.mode==='waiting')return '等待音轨'
 return fallbacks.value[p.id]>now.value?'已回退 SFU':'SFU 转发'
}
function direction(link:Direction|undefined,sender:(typeof nodes.value)[number]){
 const path=link?.route==='p2p'?'P2P':link?.route==='sfu'?'SFU':'路径待确认'
 const receive=sender.forced||sender.report?.muted?'对方已静音':link?.receiving==='sound'?'检测到声音':link?.receiving==='quiet'?'暂未检测到声音':'等待接收状态'
 return `${path} · ${receive}`
}
</script>
<template>
<section class="links" aria-label="语音连接">
 <div class="heading"><div><h2>{{name}} · 语音连接</h2><small>{{members.length}} 人在线 · {{connected}} 人已连接语音</small></div><label><input v-model="all" type="checkbox"> 显示全部 SFU</label></div>
 <div ref="chart" class="chart" aria-label="成员连接网状图">
  <p v-if="!nodes.length" class="empty">频道暂无成员</p>
  <button v-for="p in shown" :key="p.id" type="button" class="link" :class="[p.mode,{chosen:p.id===pair,recent:fallbacks[p.id]>now}]"
    :style="{left:`${(p.a.x+p.b.x)/2}px`,top:`${(p.a.y+p.b.y)/2}px`,width:`${Math.hypot(p.b.x-p.a.x,p.b.y-p.a.y)}px`,'--angle':`${Math.atan2(p.b.y-p.a.y,p.b.x-p.a.x)}rad`}"
    :aria-label="`${p.a.name}和${p.b.name}，${label(p)}`" :aria-pressed="p.id===pair" @click="pair=p.id"><span>{{label(p)}}</span></button>
  <button v-for="n in nodes" :key="n.id" type="button" class="node" :class="{off:!n.report?.connected}"
   :style="{left:`${n.x}px`,top:`${n.y}px`}" :aria-pressed="n.id===picked" :title="n.name" @click="chooseMember(n.id)">{{n.report?.connected?'●':'○'}} {{n.name}}</button>
 </div>
 <div class="legend"><span class="p2p">━━ P2P 直连</span><span class="sfu">┄┄ SFU 转发</span><span class="trying">┄┄ 尝试直连</span><span>○ 语音未连接或状态未知</span></div>
 <div class="detail" aria-live="polite">
  <template v-if="detail"><strong>{{detail.a.name}} ↔ {{detail.b.name}} · {{label(detail)}}</strong>
   <div class="directions"><div>{{detail.a.name}} 接收 {{detail.b.name}}<small>{{direction(detail.ab,detail.b)}}</small></div><div>{{detail.b.name}} 接收 {{detail.a.name}}<small>{{direction(detail.ba,detail.a)}}</small></div></div>
  </template>
  <template v-else-if="member"><strong>{{member.name}}</strong><small>{{member.report?.connected?'点击连线查看双向收音状态':member.report?'未连接语音':'语音状态未知'}}</small></template>
  <template v-else><strong>连接详情</strong><small>点击成员显示相关 SFU 连线，点击连线查看收音状态。</small></template>
 </div>
</section>
</template>
<style scoped>
.links{margin-top:16px;border-top:1px solid var(--line);padding-top:14px}.heading{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}.heading h2{margin:0 0 4px;font-size:1rem}.chart{position:relative;height:clamp(230px,35vh,350px);margin:12px 0 8px;border:1px solid var(--line);border-radius:10px;background:radial-gradient(circle,var(--line) 1px,transparent 1px);background-size:20px 20px}.chart button{position:absolute;display:block;padding:0;min-height:0}.chart .node{z-index:2;transform:translate(-50%,-50%);max-width:min(24%,12ch);white-space:nowrap;text-overflow:ellipsis;overflow:hidden;padding:5px 8px}.node[aria-pressed=true]{outline:2px solid #409a85}.node.off{opacity:.8}.chart .link{height:16px;overflow:visible;border:0;background:none;transform:translate(-50%,-50%) rotate(var(--angle));border-radius:0}.link:before{content:'';position:absolute;inset:7px 0 auto;border-top:2px dashed currentColor}.link.p2p:before{border-top-style:solid}.link span{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(calc(-1 * var(--angle)));white-space:nowrap;font-size:11px;padding:1px 5px;border:1px solid currentColor;border-radius:4px;background:var(--panel,#161e2a);color:inherit}.chart .link.chosen,.chart .link:focus-visible,.chart .link:hover{z-index:1;filter:brightness(1.22)}.chart .link.sfu:not(.chosen):not(.recent):not(:hover):not(:focus-visible) span,.chart .link.waiting:not(.chosen):not(:hover):not(:focus-visible) span{font-size:0;padding:1px}.p2p{color:#269c82}.sfu,.mixed{color:#638ccc}.trying{color:#b98930}.waiting{color:#8995a5}.legend{display:flex;gap:10px;flex-wrap:wrap;font-size:12px}.detail{margin-top:10px;border:1px solid var(--line);border-radius:8px;padding:10px}.detail small{display:block;margin-top:4px}.directions{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin-top:8px}.directions div{border:1px solid var(--line);border-radius:6px;padding:7px}.empty{text-align:center;margin-top:90px}
</style>
