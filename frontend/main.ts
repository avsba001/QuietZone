import { createApp } from 'vue'
import Room from './Room.vue'

createApp(Room).mount('#app')
const roomScript = '/lab/room.js'
void import(/* @vite-ignore */ roomScript).catch(() => {
  const state = document.getElementById('state')
  if (state) state.textContent = '语音模块加载失败，请刷新页面。'
  document.querySelector<HTMLButtonElement>('#join')!.disabled = true
})
