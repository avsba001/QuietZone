<script setup lang="ts">
import {computed} from 'vue'
const props=defineProps<{name:string}>()
const palette=[['#87d9c7','#214d51'],['#93b6ff','#233b60'],['#f1b784','#8b4228'],['#b8a8ed','#4d4278'],['#eda1b1','#71324a'],['#a1c9cb','#385567']]
const colors=computed(()=>palette[Array.from(props.name).reduce((n,c)=>n+(c.codePointAt(0)??0),0)%palette.length])
</script>
<template><span class="member-avatar" :style="{background:colors[0]}" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><path d="M6 23L7 7Q8 4 17 12Q20 11 24 12L32 6Q34 5 34 23Q35 35 20 35Q5 35 6 23" :fill="colors[1]"/><ellipse cx="20" cy="25" rx="11" ry="8" fill="#fff1da"/><path d="M14 23v2m12-2v2M18 28q2 2 4 0" stroke="#263344" stroke-width="2" stroke-linecap="round"/></svg></span></template>
<style scoped>.member-avatar{display:inline-flex;width:30px;height:30px;border-radius:50%;flex:none;overflow:hidden}.member-avatar svg{width:100%;height:100%}</style>
