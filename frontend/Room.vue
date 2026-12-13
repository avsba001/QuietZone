<script setup lang="ts">
import { ref } from 'vue'
import { AudioLines, Moon, Sun, FlaskConical, Activity, Mic, Volume2, LogOut, Headphones } from 'lucide-vue-next'

function initialTheme() {
  try {
    const saved = localStorage.getItem('quietzone-theme')
    if (saved === 'light' || saved === 'dark') return saved
  } catch {}
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}
const theme = ref(initialTheme())
function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
  try { localStorage.setItem('quietzone-theme', theme.value) } catch {}
}
const join = ref<HTMLButtonElement | null>(null)
</script>

<template>
  <div class="workspace" :data-theme="theme">
    <header class="top">
      <div class="brand"><span class="mark"><AudioLines :size="21" /></span>QuietZone</div>
      <button class="icon" type="button" @click="toggleTheme" :title="theme === 'dark' ? '切换浅色主题' : '切换深色主题'" :aria-label="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"><Sun v-if="theme === 'dark'" :size="19" /><Moon v-else :size="19" /></button>
    </header>
    <div class="layout">
      <aside class="sidebar">
        <span class="label">频道</span>
        <div class="channel" aria-current="page"><Headphones :size="17" />语音测试房间</div>
        <nav aria-label="诊断工具">
          <span class="label">诊断工具</span>
          <a href="/lab/"><FlaskConical :size="17" />降噪实验室</a>
          <a href="/probe-page"><Activity :size="17" />连接检测</a>
        </nav>
      </aside>
      <main class="room">
        <div class="heading"><div><span class="label">语音频道</span><h1>语音测试房间</h1></div><span class="tag">测试环境</span></div>
        <section aria-labelledby="access-title">
          <h2 id="access-title">房间接入</h2>
          <form @submit.prevent="join?.click()">
            <label for="name">昵称<input id="name" maxlength="24" autocomplete="nickname" placeholder="输入昵称"></label>
            <label for="pin"><span id="pin-label">口令</span><input id="pin" type="password" autocomplete="off"></label>
            <button id="join" ref="join" class="primary" type="submit" disabled>加入频道</button>
          </form>
          <label class="direct"><input id="direct" type="checkbox" checked aria-describedby="direct-note">允许 P2P 直连</label>
          <p id="direct-note" class="hint">双方启用时可能相互获知公网 IP。关闭后经 LiveKit 转发，仍可能使用 UDP。</p>
        </section>
        <section class="roster" aria-labelledby="roster-title">
          <div class="section-heading"><h2 id="roster-title">房间成员</h2><span id="count" class="tag">0 / 10</span></div>
          <div id="members"></div>
          <p class="empty">尚无可显示的成员</p>
        </section>
        <footer class="controls">
          <p id="state" role="status" aria-live="polite">正在加载语音模块</p>
          <div class="actions">
            <span><Mic :size="16" /><button id="mute" type="button" disabled>静音</button></span>
            <span><Volume2 :size="16" /><button id="play" type="button" disabled>恢复播放</button></span>
            <span class="leave"><LogOut :size="16" /><button id="leave" type="button" disabled>退出</button></span>
          </div>
        </footer>
      </main>
    </div>
  </div>
</template>

<style src="./room.css"></style>
