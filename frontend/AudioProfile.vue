<script setup lang="ts">
import {ref} from 'vue'
import type {Profile} from './profile'
const props=defineProps<{save:(id:number,audio:Profile,inherit:boolean)=>Promise<void>}>()
const rates=[0,8,12,16,24,32,48,64,96,128,192]
const dialog=ref<HTMLDialogElement>(),draft=ref<Profile>({level:6,kbps:48,music:false,stereo:false,dtx:true})
const title=ref(''),id=ref(0),parent=ref(0),inherit=ref(false),error=ref(''),saving=ref(false)
function open(c:{name:string;id:number;parent:number;inherit:boolean;audio:Profile}){
 title.value=c.name;id.value=c.id;parent.value=c.parent;inherit.value=c.inherit;draft.value={...c.audio};error.value='';dialog.value?.showModal()
}
defineExpose({open})
function mode(music:boolean){
 Object.assign(draft.value,{music,stereo:music,dtx:!music})
}
function preset(){
 const p=draft.value
 if(p.level){p.kbps=rates[p.level];mode(p.level>=8)}
}
async function submit(){
 if(saving.value)return
 saving.value=true
 try{await props.save(id.value,draft.value,inherit.value);dialog.value?.close()}
 catch(e){error.value=e instanceof Error?e.message:'保存失败'}finally{saving.value=false}
}
</script>
<template>
 <dialog ref="dialog" class="preferences quality" aria-labelledby="quality-heading">
  <h2 id="quality-heading">频道音质 · {{title}}</h2>
  <form @submit.prevent="submit">
   <label v-if="parent"><input type="checkbox" v-model="inherit">跟随父频道</label>
   <fieldset :disabled="inherit"><legend>Opus · {{draft.kbps}} kbps</legend>
    <label>音质档位<select v-model.number="draft.level" @change="preset"><option v-for="(rate,i) in rates" :key="i" :value="i">{{i?`第 ${i} 档 · ${rate} kbps`:'自定义'}}</option></select></label>
    <label v-if="!draft.level">自定义码率<input type="number" v-model.number="draft.kbps" min="6" max="320" required step="1"></label>
    <label>音频模式<select v-model="draft.music" @change="mode(draft.music)"><option :value="false">语音</option><option :value="true">音乐</option></select></label>
    <label>声道<select v-model="draft.stereo"><option :value="false">单声道</option><option :value="true">双声道</option></select></label>
    <label><input type="checkbox" v-model="draft.dtx">静音期间减少流量（DTX）</label>
    <p v-if="draft.music" class="hint">音乐模式关闭浏览器回声消除、降噪和自动增益，建议佩戴耳机。</p>
   </fieldset>
   <p class="hint">码率和声道是目标值，实际效果取决于设备和网络。保存后受影响的语音连接会短暂重连，保留静音。</p>
   <p role="alert">{{error}}</p>
   <div class="tools"><button type="button" @click="dialog?.close()">取消</button><button class="primary" :disabled="saving">保存音质</button></div>
  </form>
 </dialog>
</template>
<style>
.quality form{display:block}.quality input[type=number]{width:60%}.quality input[type=checkbox]{width:16px;min-height:16px}.quality h2{overflow-wrap:anywhere}.quality .tools{justify-content:flex-end}
</style>
