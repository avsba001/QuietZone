import ts from 'typescript'
import { readFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const password = randomUUID()
const url = 'http://127.0.0.1:18445'
const exe = join(tmpdir(), `quietzone-${randomUUID()}${process.platform === 'win32' ? '.exe' : ''}`)
execFileSync('go', ['build', '-o', exe, './cmd/quietzone'])
const server = spawn(exe, ['-listen', '127.0.0.1:18445', '-db', ':memory:', '-max-users', '2'], {
  env: { ...process.env, QUIETZONE_ADMIN: password }, stdio: 'inherit'
})
let browser
try {
  await expect.poll(async () => fetch(url).then(r => r.status).catch(() => 0)).toBe(200)
  expect(server.exitCode).toBeNull()
  browser = await chromium.launch()
  const [admin, guest] = await Promise.all([browser.newPage(), browser.newPage()])
  for (const page of [admin, guest]) {
    page.setDefaultTimeout(6000)
    await page.goto(url)
    await page.getByLabel('昵称').fill(page === guest ? 'Guest' : 'Owner')
    if (page === admin) await page.locator('input[type=password]').fill(password)
    await page.getByText('加入', {exact:true}).click()
    await expect(page.locator('footer strong')).toHaveText('大厅')
  }
  const message = '<b>频道消息测试</b>'
  const chat = page => page.getByRole('log', {name:'频道消息'})
  const draft = page => page.getByRole('textbox', {name:'频道消息'})
  await draft(guest).fill(message)
  await guest.getByRole('button',{name:'发送',exact:true}).click()
  await expect(chat(admin)).toContainText(message)
  await expect(chat(admin).locator('article p b')).toHaveCount(0)
  await admin.locator('.tree-name').filter({hasText:'休息区'}).click()
  await expect(chat(admin)).toContainText(message)
  await admin.locator('.tree-name').filter({hasText:'休息区'}).dblclick()
  await expect(admin.locator('footer strong')).toHaveText('休息区')
  await expect(chat(admin)).not.toContainText(message)
  await draft(admin).fill('休息区独立消息')
  await draft(admin).press('Enter')
  await expect(chat(admin)).toContainText('休息区独立消息')
  await expect(chat(guest)).not.toContainText('休息区独立消息')
  await admin.locator('.tree-name').filter({hasText:'大厅'}).dblclick()
  await expect(chat(admin)).toContainText(message)
  const outside = await admin.request.get(url+'/api/tree')
  expect((await outside.json()).chat).toBeUndefined()
  const auth = await admin.waitForRequest(r=>r.url().endsWith('/api/tree')&&!!r.headers().authorization)
  const wrong = await admin.request.post(url+'/api/chat',{headers:{authorization:auth.headers().authorization},data:{channel:5,text:'跨频道'}})
  expect(wrong.status()).toBe(409)
  await guest.locator('.disclose').click()
  await expect(guest.getByText('讨论室')).toHaveCount(0)
  await expect(admin.locator('aside .tag')).toHaveText('2 / 2')
  const third = await browser.newPage()
  expect((await third.request.post(url+'/api/join',{data:{}})).status()).toBe(409)
  await expect(guest.getByText('新增频道')).toHaveCount(0)
  const chan = (name) => admin.locator('.tree-name').filter({hasText:name})
  await chan('休息区').dragTo(chan('交流区'))
  await expect(admin.getByRole('heading',{name:'休息区'})).toBeVisible()
  await expect(admin.locator('.details .label')).toContainText('交流区')
  await chan('休息区').click({button:'right'})
  await admin.locator('.popup').getByText('移到顶级').click()
  await expect(admin.locator('.details .label')).toContainText('顶级')
  await expect(admin.locator('footer strong')).toHaveText('大厅')
  await expect(guest.locator('.tree-name').first()).toHaveAttribute('draggable','false')
  admin.once('dialog', d => d.accept('Extra'))
  await admin.getByText('新增频道').click()
  await admin.getByTitle('管理 Extra').click()
  admin.once('dialog', d => d.accept('Changed'))
  await admin.getByTitle('重命名').click()
  await expect(guest.locator('.tree-name').filter({hasText:'Changed'})).toBeVisible()
  await admin.getByTitle('上移').click()
  await expect(admin.locator('.tree-name').nth(4)).toHaveText('Changed')
  admin.once('dialog', d => d.accept())
  await admin.getByTitle('删除频道').click()
  await expect(guest.getByText('Changed')).toHaveCount(0)
  await guest.locator('.disclose').click()
  await guest.locator('.tree-name').filter({hasText:'讨论室'}).dblclick()
  await expect(admin.locator('.branch').filter({hasText:'讨论室'}).locator('.tree-member')).toHaveText('Guest')
  const member = admin.locator('.tree-member').filter({hasText:'Guest'})
  await expect(member).toHaveAttribute('draggable','true')
  await expect(admin.locator('.tree-member').filter({hasText:'Owner'})).toHaveAttribute('draggable','false')
  await expect(guest.locator('.tree-member').filter({hasText:'Guest'})).toHaveAttribute('draggable','false')
  const memberIcon = await member.locator('.lamp').boundingBox()
  const channelIcon = await chan('讨论室').locator('svg').boundingBox()
  expect(memberIcon.x - channelIcon.x).toBeGreaterThanOrEqual(16)
  await member.dragTo(chan('交流区'), {targetPosition:{x:40,y:2}})
  await expect(guest.locator('footer strong')).toHaveText('交流区')
  await expect(admin.locator('.branch').filter({has:chan('交流区')}).locator('.tree-member')).toHaveText('Guest')
  await expect(admin.locator('.line.inside')).toHaveCount(0)
  await admin.locator('.tree-member').filter({hasText:'Guest'}).click()
  await admin.getByLabel('成员音量').fill('162')
  await admin.getByText('强制闭麦',{exact:true}).click()
  await expect(admin.locator('.tree-member .locked')).toHaveCount(1)
  await admin.getByText('解除闭麦',{exact:true}).click()
  await expect(admin.locator('.tree-member .locked')).toHaveCount(0)
  await admin.getByLabel('目标频道').selectOption('4')
  await admin.getByText('移动',{exact:true}).click()
  await expect(guest.locator('footer strong')).toHaveText('协作室')
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  await guest.getByLabel('昵称').fill('Renamed')
  await guest.getByText('加入',{exact:true}).click()
  await admin.locator('.tree-member').filter({hasText:'Renamed'}).click()
  await expect(admin.getByLabel('成员音量')).toHaveValue('162')
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  expect((await third.request.post(url+'/api/join',{data:{}})).status()).toBe(200)
  await guest.getByRole('button',{name:'设置'}).click()
  await guest.getByLabel('外观').selectOption('light')
  await guest.getByLabel('播放音量').fill('35')
  await expect(guest.getByLabel('麦克风音量')).toHaveValue('100')
  await guest.getByLabel('麦克风音量').fill('150')
  await guest.getByLabel('发言方式').selectOption({label:'语音检测'})
  await guest.getByLabel('触发阈值').fill('-33')
  await guest.reload()
  await guest.getByRole('button',{name:'设置'}).click()
  await expect(guest.getByLabel('外观')).toHaveValue('light')
  await expect(guest.getByLabel('麦克风音量')).toHaveValue('150')
  await expect(guest.getByLabel('播放音量')).toHaveValue('35')
  await expect(guest.getByLabel('触发阈值')).toHaveValue('-33')
  const result=await guest.evaluate(async()=>{
    const ctx=new OfflineAudioContext(1,48000,48000)
    await ctx.audioWorklet.addModule('/lab/voice-gate.js')
    const node=new AudioWorkletNode(ctx,'voice-gate',{processorOptions:{vad:true,threshold:-30}})
    const src=ctx.createConstantSource()
    src.offset.value=.001
    src.offset.setValueAtTime(.1,.1)
    src.offset.setValueAtTime(.02,.2)
    src.offset.setValueAtTime(.001,.4)
    src.connect(node).connect(ctx.destination)
    src.start()
    const samples=(await ctx.startRendering()).getChannelData(0)
    return [.05,.15,.35,.65,.75].map(t=>Math.round(samples[t*48000]*1000))
  })
  expect(result).toEqual([0,100,20,1,0])
  const amplified=await guest.evaluate(async()=>{
    const ctx=new OfflineAudioContext(1,4800,48000)
    await ctx.audioWorklet.addModule('/lab/voice-gate.js')
    const node=new AudioWorkletNode(ctx,'voice-gate',{processorOptions:{vad:true,threshold:-12,micVolume:200}})
    const src=ctx.createConstantSource()
    src.offset.value=.2
    src.offset.setValueAtTime(.8,.05)
    src.connect(node).connect(ctx.destination)
    src.start()
    const samples=(await ctx.startRendering()).getChannelData(0)
    return [Math.round(samples[1000]*100),samples[4000]]
  })
  expect(amplified).toEqual([40,1])
  // Exercise the same capture and playback helpers with a real-time synthetic peer.
  const code=ts.transpile(readFileSync('frontend/voice.ts','utf8'),{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022})
  await guest.route('**/test-voice.js',route=>route.fulfill({contentType:'text/javascript',body:code}))
  await guest.evaluate(async()=>{
    const {audio,gate,monitor}=await import('/test-voice.js')
    const ctx=audio(), source=ctx.createOscillator(), out=ctx.createMediaStreamDestination()
    source.connect(out)
    source.start()
    const ctl=new AbortController()
    const input=out.stream.getAudioTracks()[0]
    const result=await gate(input,false,ctl.signal,()=>({vad:true,threshold:-45}),
      (db,open)=>{window.level=db;window.openGate=open},()=>{window.failed=true})
    const player=new Audio()
    player.srcObject=new MediaStream([result.track])
    const tap=monitor(player,on=>window.talking=on)
    tap.volume(1.6)
    await player.play()
    window.setMic=micVolume=>result.port.postMessage({vad:false,threshold:-45,micVolume})
    window.silence=()=>result.port.postMessage({vad:true,threshold:0})
    window.cleanup=()=>{
      tap.volume(.35)
      tap.close()
      ctl.abort()
      source.stop()
      return [player.volume,input.readyState,result.track.readyState,!!window.failed]
    }
  })
  await expect.poll(()=>guest.evaluate(()=>window.talking&&window.level>-10&&window.openGate)).toBe(true)
  await guest.evaluate(()=>window.setMic(0))
  await expect.poll(()=>guest.evaluate(()=>[window.talking,window.level])).toEqual([false,-80])
  await guest.evaluate(()=>window.setMic(50))
  await expect.poll(()=>guest.evaluate(()=>window.talking&&window.level<=-8&&window.level>=-11)).toBe(true)
  await guest.evaluate(()=>window.silence())
  await expect.poll(()=>guest.evaluate(()=>[window.talking,window.openGate])).toEqual([false,false])
  expect(await guest.evaluate(()=>window.cleanup())).toEqual([.35,'ended','ended',false])
  await guest.getByText('完成',{exact:true}).click()
  await expect(guest.locator('h1')).toHaveText('连接服务器')
  await guest.evaluate(()=>{
    const media=navigator.mediaDevices
    let allowed=false
    window.stops=0
    window.plugged=false
    media.enumerateDevices=async()=>allowed?[
      {kind:'audioinput',deviceId:'default',label:'USB Mic'},
      {kind:'audioinput',deviceId:'mic1',label:'USB Mic'},
      {kind:'audiooutput',deviceId:'out1',label:'Speakers'},
      ...(window.plugged?[{kind:'audiooutput',deviceId:'out2',label:'USB Headset'}]:[])
    ]:[{kind:'audioinput',deviceId:'',label:''}]
    media.getUserMedia=async()=>{
      if(window.deny)throw new DOMException('denied','NotAllowedError')
      allowed=true
      return {getTracks:()=>[{stop:()=>window.stops++}]}
    }
  })
  await guest.getByRole('button',{name:'设置'}).click()
  const mic=guest.locator('.preferences fieldset').first().locator('select').first()
  const speaker=guest.locator('.preferences fieldset').first().locator('select').last()
  await expect(mic.locator('option')).toHaveCount(1)
  const authorize=guest.getByText('授权麦克风并刷新设备',{exact:true})
  await authorize.click()
  await expect(mic.locator('option')).toHaveText(['系统默认 · USB Mic','USB Mic'])
  await expect(speaker.locator('option')).toHaveText(['系统默认','Speakers'])
  expect(await guest.evaluate(()=>window.stops)).toBe(1)
  await guest.evaluate(()=>{
    window.plugged=true
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
  await expect(speaker.locator('option').last()).toHaveText('USB Headset')
  await speaker.selectOption('out2')
  await mic.selectOption('mic1')
  await guest.evaluate(()=>window.deny=true)
  await authorize.click()
  await expect(guest.getByText(/麦克风权限被拒绝/)).toBeVisible()
  await expect(mic).toHaveValue('mic1')
  await expect(speaker).toHaveValue('out2')
  console.log('Two-context channel workflow passed')
} finally {
  server.kill()
  await browser?.close()
}
