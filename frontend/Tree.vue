<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ChevronDown, ChevronRight, Headphones, UserRound, AudioLines } from 'lucide-vue-next'
type Channel = { id: number; parent: number; name: string }
type Member = { id: string; channel: number; name: string; admin: boolean }
type Snapshot = { channels: Channel[]; members: Member[]; self: string }
const snapshot = ref<Snapshot>({ channels: [], members: [], self: '' })
const collapsed = ref(new Set<number>())
const me = computed(() => snapshot.value.members.find(m => m.id === snapshot.value.self))
const current = computed(() => snapshot.value.channels.find(c => c.id === me.value?.channel))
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
async function poll() { if (busy.value) return; await run(refresh) }
onMounted(() => { void poll(); timer = window.setInterval(poll, 1500) })
onUnmounted(() => window.clearInterval(timer))
</script>

<template>
  <div class="workspace tree-work" :data-theme="undefined">
    <header class="top"><div class="brand"><span class="mark"><AudioLines :size="21" /></span>QuietZone</div><span class="tag">Go 本机预览 · 未连接语音</span></header>
    <div class="layout">
      <aside class="sidebar" aria-label="频道树">
        <div class="section-heading"><h2>频道</h2><span class="tag">{{ snapshot.members.length }} / 10</span></div>
        <div v-for="{ channel, level, children } in rows" :key="channel.id" class="branch" :style="{paddingInlineStart: `${12 * level}px`}">
          <div class="tree-line" :class="{ current: channel.id === me?.channel }">
            <button v-if="children" class="disclose" type="button" :aria-expanded="!collapsed.has(channel.id)" :aria-label="(collapsed.has(channel.id) ? '展开' : '收起') + channel.name" @click="collapsed.has(channel.id) ? collapsed.delete(channel.id) : collapsed.add(channel.id)"><ChevronRight v-if="collapsed.has(channel.id)" :size="16"/><ChevronDown v-else :size="16"/></button>
            <span v-else class="disclose-spacer"></span>
            <button class="tree-name" type="button" :aria-current="channel.id === me?.channel ? 'location' : undefined" @dblclick="change(channel.id)" @keydown.enter.prevent="change(channel.id)"><Headphones :size="15"/>{{ channel.name }}</button>
          </div>
          <button v-for="member in snapshot.members.filter(m => m.channel === channel.id)" :key="member.id" class="tree-member" :class="{ current: member.id === selected }" :aria-pressed="member.id === selected" type="button" @click="selected=member.id;destination=member.channel"><UserRound :size="14"/>{{ member.name }}<small v-if="member.id === me?.id">你</small></button>
        </div>
      </aside>
      <section class="room">
        <h1>{{ current?.name ?? '连接服务器' }}</h1>
        <form v-if="!me" @submit.prevent="join">
          <label>昵称<input v-model="nickname" maxlength="24" autocomplete="nickname"></label>
          <label>管理员口令（访客留空）<input v-model="password" type="password" autocomplete="off"></label>
          <button class="primary" :disabled="busy">加入</button>
        </form>
        <div v-else class="section-heading"><p>{{ me.name }} · {{ me.admin ? '管理员' : '访客' }}</p><button type="button" @click="leave">退出</button></div>
        <form v-if="me?.admin && target" @submit.prevent="move"><p>移动 {{ target.name }}</p><label>目标频道<select v-model="destination"><option v-for="channel in snapshot.channels" :key="channel.id" :value="channel.id">{{ snapshot.channels.find(c=>c.id===channel.parent)?.name ? snapshot.channels.find(c=>c.id===channel.parent)?.name + ' / ' : '' }}{{ channel.name }}</option></select></label><button class="primary" :disabled="busy || destination === target.channel">移动</button></form>
        <p role="status">{{ status }}</p>
      </section>
    </div>
  </div>
</template>

<style>
.tree-work .layout{grid-template-columns:minmax(220px,290px) minmax(0,1fr)}.tree-work .sidebar{display:block}.tree-work .sidebar h2{margin:0 0 8px}.tree-line{display:flex;align-items:center;min-height:34px}.tree-line button,.tree-member{min-height:32px;border:0;background:transparent;padding:4px;display:flex;align-items:center;gap:7px;overflow-wrap:anywhere}.tree-line button:hover,.tree-member:hover,.tree-work .current{background:var(--selection);color:var(--accent)}.tree-name{text-align:left;flex:1}.disclose,.disclose-spacer{flex:0 0 25px;justify-content:center}.tree-work .tree-member{margin-inline-start:24px;width:calc(100% - 24px);text-align:left}.tree-member small{color:var(--muted)}.tree-work select{font:inherit;background:var(--panel);color:var(--fg);border:1px solid var(--line);min-height:40px}.tree-work .room>.section-heading{margin-top:12px}@media(max-width:670px){.tree-work .layout{grid-template-columns:minmax(0,1fr)}.tree-work .room{grid-row:1;padding-bottom:16px}}
</style>
