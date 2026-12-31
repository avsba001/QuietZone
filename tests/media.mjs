import { chromium, expect } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const secret = randomUUID(), admin = randomUUID()
const env = { ...process.env, QUIETZONE_ADMIN: admin, LIVEKIT_API_KEY: 'testkey',
  LIVEKIT_API_SECRET: secret, QUIETZONE_LIVEKIT_URL: 'ws://127.0.0.1:19880' }
const exe = join(tmpdir(), `qz-${randomUUID()}${process.platform==='win32'?'.exe':''}`)
execFileSync('go',['build','-o',exe,'./cmd/quietzone'])
const children=[]
let browser
async function start(bin,args,port,vars) {
  const proc=spawn(bin,args,{env:vars,stdio:'inherit'})
  children.push(proc)
  await expect.poll(async()=>fetch(`http://127.0.0.1:${port}/`).then(r=>r.status).catch(()=>0),{timeout:10000}).toBe(200)
  expect(proc.exitCode).toBeNull()
}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const connected=p=>expect(p.locator('footer')).toContainText('已连接语音',{timeout:15000})
const captures=p=>p.evaluate(()=>window.captures)
const packets=p=>p.evaluate(async()=>{
  let n=0
  for(const pc of window.connections)if(pc.connectionState==='connected'){
    for(const v of (await pc.getStats()).values())if(v.type==='inbound-rtp'&&v.kind==='audio')n+=v.packetsReceived
  }
  return n
})
async function checkReceiver(p,kind){
  const count=()=>p.evaluate(async kind=>{
    const active=Array.from(document.querySelectorAll('audio[data-qz-voice]')).filter(a=>!a.paused&&!a.muted&&a.volume>0&&a.readyState>=2)
    if(active.length!==1||active[0].dataset.qzVoice!==kind)return -1
    const track=active[0].srcObject.getAudioTracks()[0]
    const receiver=window.connections.flatMap(c=>c.getReceivers()).find(r=>r.track===track)
    if(!receiver||track.muted)return -1
    for(const stat of (await receiver.getStats()).values())if(stat.type==='inbound-rtp')return stat.packetsReceived
    return -1
  },kind)
  await expect.poll(count,{timeout:15000}).toBeGreaterThan(0)
  const initial=await count()
  await expect.poll(count,{timeout:10000}).toBeGreaterThan(initial+10)
  console.log(kind==='true'?'SFU':'P2P','playing receiver RTP delta',await count()-initial)
}
async function audible(p){
  await expect.poll(()=>p.evaluate(()=>Array.from(document.querySelectorAll('audio[data-qz-voice]')).filter(a=>!a.paused&&!a.muted).length),{timeout:12000}).toBe(1)
  const before=await packets(p)
  await expect.poll(()=>packets(p),{timeout:10000}).toBeGreaterThan(before+10)
  console.log('Inbound audio RTP delta:',await packets(p)-before)
}
try {
  await start(process.env.LIVEKIT_BIN||'livekit-server',[],19880,{...process.env,LIVEKIT_CONFIG:JSON.stringify({port:19880,bind_addresses:['127.0.0.1'],rtc:{node_ip:'127.0.0.1',tcp_port:19881,udp_port:19882,enable_loopback_candidate:true},keys:{testkey:secret},logging:{level:'error'}})})
  await start(exe,['-listen','127.0.0.1:19445','-db',':memory:'],19445,env)
  browser=await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']})
  const owner=await browser.newPage(), guest=await browser.newPage()
  let auth='',freeze=false,latest,deliver
  guest.on('request',r=>{if(r.url().endsWith('/api/tree')&&r.headers().authorization)auth=r.headers().authorization})
  if(process.env.QUIETZONE_TEST_MODERATION!=='1'){
    await guest.routeWebSocket('**/api/events',client=>{
      const server=client.connectToServer()
      deliver=()=>client.send(latest)
      server.onMessage(message=>{latest=message;if(!freeze)deliver()})
    })
  }
  for(const p of [owner,guest]){
    p.setDefaultTimeout(7000)
    await p.addInitScript(defaults=>{
      if(!defaults)localStorage.setItem('quietzone.settings.v1',JSON.stringify({direct:false,model:'off'}))
      window.connections=[]; window.captures=0
      window.rawTracks=[]; window.audioOptions=[];window.workers=0;window.terminated=0
      window.Worker=class extends Worker{
        constructor(...args){
          super(...args)
          if(!String(args[0]).includes('engine.js'))return
          window.workers++
          window.frames=0
          this.addEventListener('message',event=>{
            if(!event.data.y)return
            if(window.held){event.stopImmediatePropagation();window.held.push(event.data)}
            else window.frames++
          })
          window.releaseFrames=()=>{
            const held=window.held
            window.held=null
            for(const data of held)this.dispatchEvent(new MessageEvent('message',{data}))
          }
        }
        terminate(){window.terminated++;super.terminate()}
      }
      const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia=async opts=>{if(opts.audio){window.captures++;window.audioOptions.push(opts.audio)};const stream=await gum(opts);window.rawTracks.push(...stream.getAudioTracks());return stream}
      window.RTCPeerConnection=class extends RTCPeerConnection{constructor(...args){super(...args);window.connections.push(this)}}
    },process.env.QUIETZONE_TEST_DEFAULTS==='1')
    await p.goto('http://127.0.0.1:19445/')
    await p.getByLabel('昵称').fill(p===owner?'Owner':'Guest')
    if(p===owner)await p.locator('input[type=password]').fill(admin)
    await button(p,'加入').click()
    // Joining must start voice without a second click.
    await connected(p)
  }
  await Promise.all([audible(owner),audible(guest)])
  if(process.env.QUIETZONE_TEST_DEFAULTS==='1'){
    for(const p of [owner,guest])await expect(p.locator('footer')).toContainText('AI 降噪已启用')
    await button(owner,'语音连接').click()
    const graph=owner.getByRole('region',{name:'语音连接'})
    await expect(graph).toContainText('2 人已连接语音')
    await expect(guest.getByRole('region',{name:'语音连接'})).toHaveCount(0)
    const history=()=>guest.evaluate(()=>[window.captures,window.workers,window.terminated])
    const initial=await history()
    expect(initial[1]).toBeGreaterThan(0)
    const icon=owner.locator('.tree-member').filter({hasText:'Guest'}).locator('.soft-muted')
    const senders=()=>guest.evaluate(()=>window.connections.filter(c=>c.connectionState==='connected').flatMap(c=>c.getSenders()).filter(s=>s.track?.kind==='audio').map(s=>s.track.enabled))
    await checkReceiver(owner,'direct')
    // Simulate an overloaded Worker by withholding replies beyond both old limits.
    await guest.evaluate(()=>{window.held=[]})
    await expect.poll(()=>guest.evaluate(()=>window.held.length)).toBe(40)
    await guest.waitForTimeout(3300)
    expect(await guest.evaluate(()=>window.held.length)).toBe(40)
    await expect(button(guest,'静音')).toBeEnabled()
    const released=await guest.evaluate(()=>{window.releaseFrames();return window.frames})
    await expect.poll(()=>guest.evaluate(()=>window.frames)).toBeGreaterThan(released+50)
    expect(await history()).toEqual(initial)
    await expect(icon).toHaveCount(0)
    await checkReceiver(owner,'direct')
    console.log('Full AI queue recovered without muting or restarting')
    for(let i=0;i<3;i++){
      await button(guest,'静音').click()
      await expect(icon).toHaveCount(1)
      expect(await senders()).toEqual([false,false])
      await expect(owner.locator('audio[data-qz-voice="direct"]')).toHaveCount(1)
      await button(guest,'取消静音').click()
      await expect(icon).toHaveCount(0)
      expect(await senders()).toEqual([true,true])
      expect(await history()).toEqual(initial)
    }
    for(const closer of [guest,owner]){
      for(const p of [owner,guest])await checkReceiver(p,'direct')
      await graph.getByRole('button',{name:/P2P 直连/}).click()
      await expect(graph).toContainText('Owner 接收 Guest')
      await expect(graph).toContainText('Guest 接收 Owner')
      await expect(graph).toContainText('直连诊断')
      await expect(graph.locator('.metrics')).toHaveCount(2)
      await expect.poll(()=>graph.locator('.metrics').evaluateAll(blocks=>blocks.length===2&&blocks.every(block=>{
        const labels=[...block.querySelectorAll('dt')].map(node=>node.textContent)
        const values=[...block.querySelectorAll('dd')].map(node=>node.textContent||'')
        const rtt=labels.indexOf('往返延迟'),candidate=labels.indexOf('候选路径')
        return rtt>=0&&/\d/.test(values[rtt])&&candidate>=0&&values[candidate]!=='—'
      })),{timeout:15000}).toBe(true)
      await closer.evaluate(()=>{
        const track=document.querySelector('audio[data-qz-voice="direct"]').srcObject.getAudioTracks()[0]
        window.connections.find(c=>c.getReceivers().some(r=>r.track===track)).close()
      })
      for(const p of [owner,guest])await checkReceiver(p,'true')
      await expect(graph.locator('.link.sfu')).toHaveCount(1)
      await expect(graph.locator('.directions')).toContainText('SFU')
      await expect(graph).toContainText('SFU 诊断')
      await expect(graph.locator('.metrics')).toHaveCount(2,{timeout:15000})
      await expect(graph.locator('.p2p-fail')).toHaveCount(2,{timeout:15000})
      await expect(graph.locator('.p2p-fail').first()).toContainText('P2P 直连失败')
      if(closer===guest){
        await button(guest,'设置').click()
        await guest.getByLabel('允许 P2P 直连').uncheck()
        await guest.getByLabel('允许 P2P 直连').check()
        await button(guest,'完成').click()
      }
    }
    await owner.locator('.tree-member').filter({hasText:'Guest'}).click()
    await button(owner,'强制闭麦').click()
    await expect(button(guest,'管理员已闭麦')).toBeDisabled()
    await connected(guest)
    await expect(owner.locator('audio[data-qz-voice]')).toHaveCount(0)
    expect(await history()).toEqual(initial)
    await button(owner,'解除闭麦').click()
    await expect(button(guest,'取消静音')).toBeEnabled({timeout:15000})
    await expect(icon).toHaveCount(1)
    expect((await senders()).every(x=>!x)).toBe(true)
    await button(guest,'取消静音').click()
    await expect(icon).toHaveCount(0)
    expect(await history()).toEqual(initial)
    await audible(owner)
    await button(guest,'断开语音').click()
    await expect.poll(()=>guest.evaluate(()=>window.rawTracks.every(t=>t.readyState==='ended')&&window.terminated>0)).toBe(true)
    console.log('Soft mute, moderation, Worker retention and disconnect passed',initial)
  }else if(process.env.QUIETZONE_TEST_MODERATION==='1'){
    const member=owner.locator('.tree-member').filter({hasText:'Guest'})
    await member.click()
    for(const direct of [false,true]){
      if(direct){
        for(const page of [owner,guest]){
          await button(page,'设置').click()
          await page.getByLabel('允许 P2P 直连').check()
          await button(page,'完成').click()
        }
        await expect(owner.locator('audio[data-qz-voice="direct"]')).toHaveCount(1,{timeout:15000})
      }
      const energy=()=>owner.evaluate(async kind=>{
        const player=document.querySelector(`audio[data-qz-voice="${kind}"]`)
        const track=player?.srcObject?.getAudioTracks()[0]
        const receiver=window.connections.flatMap(c=>c.getReceivers()).find(r=>r.track===track)
        if(receiver)for(const stat of (await receiver.getStats()).values()){
          if(stat.type==='inbound-rtp')return stat.totalAudioEnergy
        }
        return -1
      },direct?'direct':'true')
      await expect.poll(energy).toBeGreaterThan(0)
      await button(guest,'静音').click()
      await expect(member.locator('.soft-muted')).toHaveCount(1)
      await owner.waitForTimeout(650)
      const silent=await energy()
      expect(silent).toBeGreaterThan(0)
      await owner.waitForTimeout(600)
      const quietDelta=await energy()-silent
      expect(quietDelta).toBeGreaterThanOrEqual(0)
      expect(quietDelta).toBeLessThan(1e-6)
      await button(guest,'取消静音').click()
      await expect.poll(energy).toBeGreaterThan(silent+1e-5)
      console.log('Receiver energy during mute:',direct?'P2P':'SFU',quietDelta)
      const before=await captures(owner)
      const prior=await captures(guest)
      await button(owner,'强制闭麦').click()
      await expect(button(guest,'管理员已闭麦')).toBeDisabled({timeout:15000})
      await connected(guest)
      await expect(button(owner,'静音')).toBeEnabled()
      await expect(owner.locator('audio[data-qz-voice]')).toHaveCount(0)
      await expect.poll(()=>guest.evaluate(()=>window.rawTracks.some(t=>t.readyState==='live'))).toBe(true)
      await audible(guest)
      expect(await captures(owner)).toBe(before)
      if(!direct){
        await button(owner,'设置').click()
        await owner.getByLabel('AI 降噪').selectOption('rn')
        await button(owner,'完成').click()
      }
      await expect(owner.locator('footer')).toContainText('AI 降噪已启用',{timeout:20000})
      await audible(guest)
      await button(owner,'解除闭麦').click()
      await expect(button(guest,'取消静音')).toBeEnabled({timeout:15000})
      expect(await captures(guest)).toBe(prior)
      await expect(button(owner,'静音')).toBeEnabled()
      await expect(owner.locator('footer')).toContainText('AI 降噪已启用')
      await button(guest,'取消静音').click()
      await audible(owner)
      console.log('Moderator capture and RNNoise passed:',direct?'P2P':'SFU')
    }
    await button(guest,'静音').click()
    const count=await captures(guest)
    await button(guest,'断开语音').click()
    await guest.waitForTimeout(1600)
    await expect(button(guest,'连接语音')).toBeVisible()
    await guest.locator('.tree-name').filter({hasText:'讨论室'}).dblclick()
    await expect(guest.locator('footer strong')).toHaveText('讨论室')
    await connected(guest)
    await expect(button(guest,'取消静音')).toBeEnabled()
    expect(await captures(guest)).toBe(count)
    console.log('Automatic voice on login and channel changes with mute retained')
  }else{
  await owner.evaluate(()=>{
    const play=HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play=function(){
      if(this.dataset.qzVoice)return Promise.reject(new DOMException('test autoplay block','NotAllowedError'))
      return play.call(this)
    }
    window.restorePlay=()=>{HTMLMediaElement.prototype.play=play}
  })
  await button(owner,'断开语音').click()
  await button(owner,'连接语音').click()
  await connected(owner)
  await expect(button(owner,'启用播放')).toBeVisible()
  await button(owner,'静音').click()
  await expect.poll(()=>owner.evaluate(()=>window.rawTracks.some(t=>t.readyState==='live'))).toBe(true)
  await owner.evaluate(()=>window.restorePlay())
  await button(owner,'启用播放').click()
  await expect(button(owner,'启用播放')).toHaveCount(0)
  await button(owner,'设置').click()
  await owner.getByLabel('回声消除').uncheck()
  await owner.getByLabel('自动增益').uncheck()
  await expect(owner.getByLabel('浏览器降噪')).toBeChecked()
  await button(owner,'完成').click()
  await button(owner,'取消静音').click()
  await audible(guest)
  expect(await owner.evaluate(()=>window.audioOptions.at(-1))).toMatchObject({echoCancellation:false,autoGainControl:false,noiseSuppression:true})
  console.log('Mute while playback blocked, release and capture settings verified')
  if(process.env.QUIETZONE_TEST_DENOISE==='1'){
    const select=async model=>{
      await button(owner,'设置').click()
      await owner.getByLabel('AI 降噪').selectOption(model)
      await button(owner,'完成').click()
    }
    for(const model of ['rn','gt','dp']){
      await select(model)
      await expect(owner.locator('footer')).toContainText('AI 降噪已启用',{timeout:65000})
      await audible(guest)
      expect(await owner.evaluate(()=>window.connections.filter(c=>c.connectionState==='connected').flatMap(c=>c.getSenders()).some(s=>s.track?.kind==='audio'&&!window.rawTracks.includes(s.track)))).toBe(true)
      expect(await owner.evaluate(()=>window.audioOptions.at(-1))).toMatchObject({echoCancellation:false,autoGainControl:false,noiseSuppression:false})
      console.log('Processed audio publication verified:',model)
    }
    await button(owner,'静音').click()
    await expect.poll(()=>owner.evaluate(()=>window.rawTracks.some(t=>t.readyState==='live'))).toBe(true)
    await select('off')
    await button(owner,'取消静音').click()
    await audible(guest)
    console.log('AI soft mute retains capture until model change')
  }
  const quality=async level=>{
    await button(owner,'频道音质').click()
    await owner.getByLabel('音质档位').selectOption(String(level))
    await button(owner,'保存音质').click()
    await expect(owner.locator('.quality')).not.toBeVisible()
  }
  const rates=p=>p.evaluate(()=>window.connections.filter(c=>c.connectionState==='connected').flatMap(c=>c.getSenders().filter(s=>s.track?.kind==='audio').map(s=>s.getParameters().encodings[0]?.maxBitrate)))
  await expect(button(guest,'频道音质')).toHaveCount(0)
  await quality(7)
  for(const p of [owner,guest]){
    await expect.poll(()=>rates(p),{timeout:15000}).toContain(64000)
    await audible(p)
  }
  console.log('SFU 64 kbps profile verified')
  async function direct(p,yes){
    await button(p,'设置').click()
    await p.getByLabel('允许 P2P 直连').setChecked(yes)
    await button(p,'完成').click()
  }
  async function route(kind){
    for (const p of [owner,guest]){
      await expect(p.locator(`audio[data-qz-voice="${kind}"]`)).toHaveCount(1,{timeout:12000})
      await expect.poll(()=>p.evaluate(()=>Array.from(document.querySelectorAll('audio[data-qz-voice]')).filter(a=>!a.paused&&!a.muted&&a.volume>0&&a.readyState>=2).map(a=>a.dataset.qzVoice)),{timeout:12000}).toEqual([kind])
      const n=await packets(p)
      await expect.poll(()=>packets(p)).toBeGreaterThan(n+5)
    }
    console.log('Verified route:',kind)
  }
  await direct(owner,true)
  await direct(guest,true)
  await route('direct')
  if(process.env.QUIETZONE_TEST_DENOISE==='1'){
    await button(owner,'设置').click()
    await owner.getByLabel('AI 降噪').selectOption('rn')
    await button(owner,'完成').click()
    await expect(owner.locator('footer')).toContainText('AI 降噪已启用',{timeout:20000})
    await route('direct')
    expect(await owner.evaluate(()=>{
      const direct=document.querySelector('audio[data-qz-voice="direct"]').srcObject.getAudioTracks()[0]
      const senders=window.connections.filter(c=>c.connectionState==='connected').flatMap(c=>c.getSenders().map(s=>({track:s.track,direct:c.getReceivers().some(r=>r.track===direct)}))).filter(s=>s.track?.kind==='audio')
      return senders.length===2 && senders.some(s=>s.direct) && senders.every(s=>s.track===senders[0].track&&!window.rawTracks.includes(s.track))
    })).toBe(true)
    console.log('Shared processed track on P2P and SFU verified')
    await button(owner,'设置').click()
    await owner.getByLabel('AI 降噪').selectOption('off')
    await button(owner,'完成').click()
    await expect(owner.locator('footer')).not.toContainText('AI 降噪已启用')
    await route('direct')
  }
  await direct(guest,false)
  await route('true')
  await direct(guest,true)
  await route('direct')
  for(const p of [owner,guest])await expect.poll(()=>rates(p)).toEqual([64000,64000])
  console.log('P2P 64 kbps profile verified')
  await guest.evaluate(()=>{
    const track=document.querySelector('audio[data-qz-voice="direct"]').srcObject.getAudioTracks()[0]
    const pc=window.connections.find(c=>c.getReceivers().some(r=>r.track===track))
    if(!pc)throw Error('Direct transport missing')
    pc.close()
  })
  await route('true')
  await direct(guest,false)
  await route('true')
  await direct(guest,true)
  await route('direct')
  await owner.locator('.tree-member').filter({hasText:'Guest'}).click()
  const prior=await captures(guest)
  await button(owner,'强制闭麦').click()
  await expect(button(guest,'管理员已闭麦')).toBeDisabled({timeout:15000})
  await connected(guest)
  await expect.poll(()=>guest.evaluate(()=>window.rawTracks.some(t=>t.readyState==='live'))).toBe(true)
  await expect(owner.locator('audio[data-qz-voice]')).toHaveCount(0)
  await audible(guest)
  await button(owner,'解除闭麦').click()
  await expect(button(guest,'取消静音')).toBeEnabled({timeout:15000})
  expect(await captures(guest)).toBe(prior)
  await button(guest,'取消静音').click()
  await route('direct')
  await button(owner,'禁止直连').click()
  await route('true')
  await direct(owner,false)
  await button(owner,'允许直连').click()
  await button(guest,'静音').click()
  await expect(button(guest,'取消静音')).toBeVisible()
  const count=await captures(guest)
  await owner.locator('.tree-name').filter({hasText:'大厅'}).click()
  await quality(9)
  await expect.poll(()=>rates(owner),{timeout:15000}).toContain(128000)
  await expect(guest.locator('.channel-hero')).toContainText('128 kbps')
  await connected(guest)
  expect(await captures(guest)).toBe(count)
  console.log('Music profile and mute retention verified')
  await guest.locator('.tree-name').filter({hasText:'讨论室'}).dblclick()
  await expect(guest.locator('footer strong')).toHaveText('讨论室')
  await connected(guest)
  for(const p of [owner,guest])await expect(p.locator('audio[data-qz-voice]')).toHaveCount(0)
  const baseline=await Promise.all([packets(owner),packets(guest)])
  await guest.waitForTimeout(2000)
  const delta=await Promise.all([packets(owner),packets(guest)])
  console.log('Separated RTP deltas:',delta.map((n,i)=>n-baseline[i]))
  expect(delta).toEqual(baseline)
  await owner.locator('.tree-member').filter({hasText:'Guest'}).click({button:'right'})
  await button(owner,'移到我的频道').click()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await connected(guest)
  await audible(guest)
  expect(await captures(guest)).toBe(count)
  await expect(owner.locator('audio[data-qz-voice]')).toHaveCount(0)
  await button(guest,'取消静音').click()
  await audible(owner)
  // Keep the guest on a stale snapshot so the channel watcher cannot disconnect it.
  freeze=true
  const headers={Authorization:auth}
  const state=await (await guest.request.get('http://127.0.0.1:19445/api/tree',{headers})).json()
  const old=await guest.request.post('http://127.0.0.1:19445/api/voice',{headers,data:{channel:1}})
  const {token}=await old.json()
  await guest.route('**/api/tree',r=>r.fulfill({json:state}))
  await owner.locator('.tree-member').filter({hasText:'Guest'}).click()
  await owner.getByLabel('目标频道').selectOption('3')
  await button(owner,'移动').click()
  await expect(owner.locator('audio[data-qz-voice]')).toHaveCount(0)
  await expect(guest.locator('footer')).toContainText('未连接语音')
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  const stale=await guest.request.get('http://127.0.0.1:19445/rtc/validate',{headers:{Authorization:`Bearer ${token}`}})
  expect(stale.status()).toBe(401)
  console.log('Stale roster: SFU removal and token rejection passed')
  await guest.unroute('**/api/tree')
  freeze=false;deliver()
  await expect(guest.locator('footer strong')).toHaveText('讨论室')
  await connected(guest)
  await button(guest,'断开语音').click()
  await guest.locator('.tree-name').filter({hasText:'大厅'}).dblclick()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await connected(guest)
  console.log('Media workflow passed')
  }
} finally {
  for(const proc of children.reverse())proc.kill()
  await browser?.close()
}
