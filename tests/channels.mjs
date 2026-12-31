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
  const adminContext = await browser.newContext(), guestContext = await browser.newContext()
  const [admin, guest] = await Promise.all([adminContext.newPage(), guestContext.newPage()])
  let reads=0
  admin.on('request',r=>{if(r.url().endsWith('/api/tree'))reads++})
  await guest.addInitScript(()=>{
    window.WebSocket=class extends WebSocket{
      constructor(...args){super(...args);if(this.url.endsWith('/api/events'))window.events=this}
    }
  })
  for (const page of [admin, guest]) {
    await page.addInitScript(() => {
      window.__spoken = []
      class FakeUtterance {
        constructor(text) { this.text = text; this.lang = ''; this.voice = null }
      }
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true })
      Object.defineProperty(window, 'speechSynthesis', {
        value: {
          paused: false,
          speak(u) {
            window.__spoken.push({ text: u.text, lang: u.lang })
            setTimeout(() => u.onend?.(), 0)
          },
          cancel() { window.__cancelled = (window.__cancelled || 0) + 1 },
          resume() {},
          getVoices() { return [] },
        },
        configurable: true,
      })
    })
  }
  for (const page of [admin, guest]) {
    page.setDefaultTimeout(6000)
    await page.goto(url)
    const joinButton=page.getByRole('button',{name:'加入',exact:true})
    await expect(joinButton).toBeDisabled()
    await page.getByLabel('昵称').fill(' 　\u200b')
    await expect(joinButton).toBeDisabled()
    await page.getByLabel('昵称').fill(page === guest ? 'Guest' : 'Owner')
    if (page === admin) await page.locator('input[type=password]').fill(password)
    await expect(page.getByLabel('在此浏览器保持登录 30 天')).toBeChecked()
    await page.getByText('加入', {exact:true}).click()
    await expect(page.locator('footer strong')).toHaveText('大厅')
  }
  for(const page of [admin,guest])await expect(page).toHaveTitle('quietzone 频道树')
  for(const page of [admin,guest]){
    const cookies=await page.context().cookies()
    const session=cookies.find(cookie=>cookie.name==='qz_session')
    expect(session).toBeTruthy()
    expect(session.httpOnly).toBe(true)
    expect(session.sameSite).toBe('Strict')
    expect(session.path).toBe('/')
    const remember=cookies.find(cookie=>cookie.name==='qz_remember')
    expect(remember).toBeTruthy()
    expect(remember.httpOnly).toBe(true)
    expect(remember.sameSite).toBe('Strict')
    expect(remember.path).toBe('/')
    expect(remember.expires).toBeGreaterThan(Date.now()/1000+29*24*3600)
    const scriptVisible=await page.evaluate(()=>document.cookie)
    expect(scriptVisible).not.toContain('qz_session')
    expect(scriptVisible).not.toContain('qz_remember')
  }
  // Dropping only the short session cookie must restore the same member using qz_remember.
  const guestID=await guest.evaluate(async()=> (await (await fetch('/api/tree')).json()).self)
  await guest.context().clearCookies({name:'qz_session'})
  await guest.reload()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await expect(admin.locator('.tree-member')).toHaveCount(2)
  await expect.poll(()=>guest.evaluate(()=>window.events?.readyState)).toBe(1)
  expect(await guest.evaluate(async()=> (await (await fetch('/api/tree')).json()).self)).toBe(guestID)
  expect((await guest.context().cookies()).some(cookie=>cookie.name==='qz_session')).toBe(true)
  await expect.poll(()=>admin.evaluate(()=>window.__spoken)).toContainEqual({text:'Guest 进入频道',lang:'zh-CN'})
  expect(await guest.evaluate(()=>window.__spoken)).toEqual([])
  await guest.getByRole('button',{name:'设置'}).click()
  await expect(guest.getByRole('button',{name:'保存标题'})).toHaveCount(0)
  await expect(guest.getByLabel('成员进出时语音播报')).toBeChecked()
  await guest.getByRole('button',{name:'完成'}).click()
  await admin.getByRole('button',{name:'设置'}).click()
  await admin.getByRole('textbox',{name:'标题',exact:true}).fill('QuietZone <测试大厅>')
  await admin.getByRole('button',{name:'保存标题'}).click()
  for(const page of [admin,guest])await expect(page).toHaveTitle('QuietZone <测试大厅>')
  await admin.getByRole('textbox',{name:'标题',exact:true}).clear()
  await admin.getByRole('button',{name:'保存标题'}).click()
  for(const page of [admin,guest])await expect(page).toHaveTitle('quietzone 频道树')
  await admin.getByRole('button',{name:'完成'}).click()
  const message = '<b>频道消息测试</b>'
  const chat = page => page.locator('.chat-log')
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
  await expect(admin.locator('footer strong')).toHaveText('大厅')
  await expect(chat(admin).locator('article')).toHaveCount(0)
  const outside = await admin.request.get(url+'/api/tree')
  expect((await outside.json()).chat).toBeUndefined()
  expect((await admin.request.post(url+'/api/chat',{data:{text:'旧接口'}})).status()).toBe(404)
  const images=guest.getByRole('button',{name:'发送图片'})
  await expect(images).toHaveCount(0)
  const toggle=async()=>{
    await admin.getByRole('button',{name:'设置'}).click()
    await admin.getByLabel('允许全服图片聊天').click()
    await admin.getByText('完成',{exact:true}).click()
  }
  await toggle()
  await expect(images).toBeVisible()
  const png=await guest.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1])
  await guest.waitForTimeout(1050)
  await guest.locator('input[type=file]').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await expect(chat(admin).locator('img')).toBeVisible()
  await chat(admin).locator('.photo').click()
  await expect(admin.locator('.preview img')).toBeVisible()
  await admin.keyboard.press('Escape')
  for(const type of ['paste','drop']){
    await guest.waitForTimeout(1100)
    await draft(guest).evaluate((input,{png,type})=>{
      const data=new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'screen.png',{type:'image/png'}))
      input.dispatchEvent(type==='paste'?new ClipboardEvent(type,{clipboardData:data,bubbles:true}):new DragEvent(type,{dataTransfer:data,bubbles:true}))
    },{png,type})
    await expect(chat(admin).locator('img')).toHaveCount(type==='paste'?2:3)
  }
  await toggle()
  await expect(images).toHaveCount(0)
  await guest.evaluate(()=>window.events.close())
  await expect(guest.getByText(/正在重连/)).toBeVisible()
  await draft(admin).fill('断线期间')
  await draft(admin).press('Enter')
  await expect(chat(admin)).toContainText('断线期间')
  await expect(guest.getByText(/正在重连/)).toHaveCount(0)
  await expect(chat(guest)).not.toContainText('断线期间')
  await guest.waitForTimeout(1050)
  await draft(guest).fill('重连成功')
  await draft(guest).press('Enter')
  await expect(chat(admin)).toContainText('重连成功')
  expect(reads).toBe(2)
  await guest.getByRole('button',{name:'设置'}).click()
  await guest.getByLabel('本页消息上限').selectOption('10')
  await guest.getByText('完成',{exact:true}).click()
  // Inject a burst only into this browser to exercise local trimming without network delays.
  await guest.evaluate(()=>{
    for(let id=100;id<=110;id++){
      window.events.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({
        id,revision:1000,channel:1,sender:'test',name:'test',text:'临时消息'+id,image:'',at:new Date().toISOString()
      })}))
    }
  })
  await expect(chat(guest).locator('article')).toHaveCount(10)
  await expect(chat(guest)).not.toContainText('临时消息100')
  await expect(chat(guest)).toContainText('临时消息110')
  expect(await guest.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage))).not.toContain('临时消息')
  await guest.locator('.disclose').click()
  await expect(guest.getByText('讨论室')).toHaveCount(0)
  await expect(admin.locator('aside .tag')).toHaveText('2 / 2')
  const third = await browser.newPage()
  expect((await third.request.post(url+'/api/join',{data:{name:'Third'}})).status()).toBe(409)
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
  await admin.getByRole('button',{name:'设置'}).click()
  await admin.getByLabel('成员进出时语音播报').uncheck()
  await admin.getByRole('button',{name:'完成'}).click()
  await admin.evaluate(()=>window.__spoken=[])
  await guest.locator('.disclose').click()
  await guest.locator('.tree-name').filter({hasText:'讨论室'}).dblclick()
  await expect(admin.locator('.branch').filter({hasText:'讨论室'}).locator('.tree-member')).toHaveText('Guest')
  expect(await admin.evaluate(()=>window.__spoken)).toEqual([])
  await admin.getByRole('button',{name:'设置'}).click()
  await admin.getByLabel('成员进出时语音播报').check()
  await admin.getByRole('button',{name:'完成'}).click()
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
  await admin.evaluate(()=>window.__spoken=[])
  await admin.getByLabel('目标频道').selectOption('1')
  await admin.getByText('移动',{exact:true}).click()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await expect.poll(()=>admin.evaluate(()=>window.__spoken)).toContainEqual({text:'Guest 进入频道',lang:'zh-CN'})
  await admin.evaluate(()=>window.__spoken=[])
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  await expect.poll(async()=>{const cookies=await guest.context().cookies();return cookies.some(cookie=>cookie.name==='qz_session'||cookie.name==='qz_remember')}).toBe(false)
  await expect.poll(()=>admin.evaluate(()=>window.__spoken)).toContainEqual({text:'Guest 离开频道',lang:'zh-CN'})
  await guest.getByLabel('昵称').fill('Renamed')
  await guest.getByText('加入',{exact:true}).click()
  await admin.locator('.tree-member').filter({hasText:'Renamed'}).click()
  await expect(chat(guest).locator('article')).toHaveCount(0)
  await expect(admin.getByLabel('成员音量')).toHaveValue('162')
  await draft(guest).fill('刷新即清空')
  await draft(guest).press('Enter')
  await expect(chat(guest)).toContainText('刷新即清空')
  await guest.reload()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await expect(admin.locator('.tree-member')).toHaveCount(2)
  await expect(guest.getByRole('button',{name:'加入',exact:true})).toHaveCount(0)
  await expect(chat(guest).locator('article')).toHaveCount(0)
  // The reloaded page authenticated its chat WebSocket with the browser cookie.
  await expect.poll(()=>guest.evaluate(()=>window.events?.readyState)).toBe(1)
  await guest.waitForTimeout(1050)
  await draft(guest).fill('刷新后仍在线')
  await draft(guest).press('Enter')
  await expect(chat(admin)).toContainText('刷新后仍在线')
  // Explicit 退出 still clears the cookie and requires re-joining.
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  await guest.getByLabel('昵称').fill('Reloaded')
  await guest.getByText('加入',{exact:true}).click()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  // A second tab in the same browser shares the remembered login. The active
  // tab owns events/voice; switching tabs must take over without a reload.
  const tab2 = await guest.context().newPage()
  tab2.setDefaultTimeout(6000)
  await tab2.addInitScript(()=>{
    window.WebSocket=class extends WebSocket{constructor(...args){super(...args);if(this.url.endsWith('/api/events'))window.events=this}}
  })
  await tab2.goto(url)
  await expect(tab2.getByRole('button',{name:'加入',exact:true})).toHaveCount(0)
  await expect(tab2.locator('footer strong')).toHaveText('大厅')
  await tab2.bringToFront()
  await tab2.locator('footer .footer-state').click()
  await expect(tab2.getByRole('button',{name:'在此页继续',exact:true})).toHaveCount(0)
  await expect.poll(()=>tab2.evaluate(()=>window.events?.readyState)).toBe(1)
  await expect(guest.locator('footer')).toContainText('此页待命')
  await expect(guest.getByRole('button',{name:'在此页继续',exact:true})).toBeVisible()
  await expect(admin.locator('.tree-member')).toHaveCount(2)
  await guest.waitForTimeout(1100)
  await draft(tab2).fill('第二标签页接管')
  await draft(tab2).press('Enter')
  await expect(chat(admin)).toContainText('第二标签页接管')
  await guest.bringToFront()
  await guest.locator('footer .footer-state').click()
  await expect(guest.locator('footer')).not.toContainText('此页待命')
  await expect(guest.getByRole('button',{name:'在此页继续',exact:true})).toHaveCount(0)
  await expect.poll(()=>guest.evaluate(()=>window.events?.readyState)).toBe(1)
  await expect(tab2.locator('footer')).toContainText('此页待命')
  await expect(admin.locator('.tree-member')).toHaveCount(2)
  await guest.waitForTimeout(1100)
  await draft(guest).fill('切回旧标签页')
  await draft(guest).press('Enter')
  await expect(chat(admin)).toContainText('切回旧标签页')
  // When the active tab closes, a visible standby tab takes over by itself.
  await tab2.bringToFront()
  await tab2.locator('footer .footer-state').click()
  await expect(guest.locator('footer')).toContainText('此页待命')
  await tab2.close()
  await expect(guest.locator('footer')).not.toContainText('此页待命',{timeout:15000})
  await expect(guest.getByRole('button',{name:'在此页继续',exact:true})).toHaveCount(0)
  await expect.poll(()=>guest.evaluate(()=>window.events?.readyState)).toBe(1)
  await guest.waitForTimeout(1100)
  await draft(guest).fill('接管后仍在线')
  await draft(guest).press('Enter')
  await expect(chat(admin)).toContainText('接管后仍在线')
  // Route synthetic SFU and direct players through the normal output-device watcher.
  const ownerRow = guest.locator('.tree-member').filter({hasText:'Owner'})
  await guest.locator('.tree-member').filter({hasText:'Reloaded'}).click({button:'right'})
  await expect(guest.locator('.popup')).toBeVisible()
  await expect(guest.locator('.popup')).not.toContainText('本地静音')
  await guest.keyboard.press('Escape')
  await ownerRow.click()
  await guest.getByLabel('成员音量').fill('162')
  await guest.evaluate(async()=>{
    const {members}=await (await fetch('/api/tree')).json()
    const ctx=new AudioContext()
    const source=ctx.createOscillator(), dest=ctx.createMediaStreamDestination()
    source.connect(dest)
    source.start()
    for(const route of ['true','direct']){
      const el=document.createElement('audio')
      el.dataset.qzVoice=route
      el.dataset.peer=members.find(m=>m.name==='Owner').id
      el.srcObject=dest.stream
      document.body.append(el)
    }
  })
  await guest.getByRole('button',{name:'设置'}).click()
  await guest.getByRole('slider',{name:/播放音量/}).fill('50')
  await guest.getByRole('button',{name:'完成'}).click()
  const levels=()=>guest.locator('audio[data-qz-voice]').evaluateAll(players=>players.map(p=>Math.round(p.volume*100)))
  await expect.poll(levels).toEqual([81,81])
  await ownerRow.click({button:'right'})
  await guest.locator('.popup').getByText('本地静音',{exact:true}).click()
  await expect.poll(levels).toEqual([0,0])
  await expect(ownerRow.locator('[aria-label="已在本地静音"]')).toBeVisible()
  await expect(guest.getByLabel('成员音量')).toBeDisabled()
  await expect(admin.locator('[aria-label="已在本地静音"]')).toHaveCount(0)
  await ownerRow.click({button:'right'})
  await guest.locator('.popup').getByText('取消本地静音',{exact:true}).click()
  await expect.poll(levels).toEqual([81,81])
  await expect(guest.getByLabel('成员音量')).toHaveValue('162')
  const protectedRoom = guest.locator('.tree-name').filter({hasText:'休息区'})
  async function setRoomPassword(value) {
    await chan('休息区').click({button:'right'})
    await admin.locator('.popup').getByText('频道密码').click()
    await admin.getByLabel('新频道密码').fill(value)
    await admin.getByText('保存密码设置',{exact:true}).click()
    await expect(admin.getByLabel('新频道密码')).toHaveCount(0)
  }
  const roomPassword = randomUUID()
  await setRoomPassword(roomPassword)
  await expect(protectedRoom.locator('[aria-label="密码保护"]')).toBeVisible()
  await protectedRoom.dblclick()
  await guest.getByLabel('输入频道密码').fill(randomUUID())
  await guest.getByText('确认进入').click()
  await expect(guest.getByText('频道密码错误')).toBeVisible()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await guest.getByLabel('输入频道密码').fill(roomPassword)
  await guest.getByLabel(/记住 180 天/).check()
  await guest.getByText('确认进入').click()
  await expect(guest.locator('footer strong')).toHaveText('休息区')
  expect(await guest.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage))).not.toContain(roomPassword)
  await guest.reload()
  await expect(guest.locator('footer strong')).toHaveText('休息区')
  await expect(admin.locator('.tree-member')).toHaveCount(2)
  // Explicit logout drops the login session but keeps the 180-day channel access cookie.
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  await guest.getByText('加入',{exact:true}).click()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await protectedRoom.dblclick()
  await expect(guest.locator('footer strong')).toHaveText('休息区')
  await guest.locator('.tree-name').filter({hasText:'大厅'}).dblclick()
  await expect(guest.locator('footer strong')).toHaveText('大厅')
  await setRoomPassword(randomUUID())
  await protectedRoom.dblclick()
  await expect(guest.getByLabel('输入频道密码')).toBeVisible()
  await guest.locator('dialog[open]').getByText('取消').click()
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  expect((await third.request.post(url+'/api/join',{data:{name:'Third'}})).status()).toBe(200)
  await guest.getByRole('button',{name:'设置'}).click()
  await expect(guest.getByLabel('本页消息上限')).toHaveValue('10')
  await guest.getByLabel('外观').selectOption('light')
  await guest.getByLabel('成员进出时语音播报').uncheck()
  await guest.getByRole('slider',{name:/播放音量/}).fill('35')
  await expect(guest.getByLabel('麦克风音量')).toHaveValue('100')
  await guest.getByLabel('麦克风音量').fill('150')
  await guest.getByLabel('发言方式').selectOption({label:'语音检测'})
  await expect(guest.getByLabel('AI 降噪')).toHaveValue('dp')
  await expect(guest.getByLabel('允许 P2P 直连')).toBeChecked()
  await guest.getByLabel('AI 降噪').selectOption('off')
  await guest.getByLabel('允许 P2P 直连').uncheck()
  await guest.getByLabel('触发阈值').fill('-33')
  await guest.reload()
  await guest.getByRole('button',{name:'设置'}).click()
  await expect(guest.getByLabel('AI 降噪')).toHaveValue('off')
  await expect(guest.getByLabel('允许 P2P 直连')).not.toBeChecked()
  await expect(guest.getByLabel('外观')).toHaveValue('light')
  await expect(guest.getByLabel('成员进出时语音播报')).not.toBeChecked()
  await expect(guest.getByLabel('麦克风音量')).toHaveValue('150')
  await expect(guest.getByRole('slider',{name:/播放音量/})).toHaveValue('35')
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
  await guest.route('**/test-notify.js*',route=>route.fulfill({
    contentType:'text/javascript',
    body:ts.transpile(readFileSync('frontend/notify.ts','utf8'),{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022})
  }))
  const queue=await guest.evaluate(async()=>{
    const spoken=[],events=[]
    let cancelled=0,last
    const original=window.speechSynthesis
    const synth={
      paused:false,resume(){},getVoices(){return []},
      cancel(){cancelled++},
      speak(u){spoken.push(u.text);last=u}
    }
    Object.defineProperty(window,'speechSynthesis',{value:synth,configurable:true})
    try{
      const {speakChinese}=await import('/test-notify.js?queue=1')
      const snap=()=>events.push([...spoken,cancelled])
      speakChinese('甲 进入频道');speakChinese('乙 离开频道');speakChinese('丙 进入频道');snap()
      last.onend();snap()
      last.onend();snap()
      last.onend();snap()
      speakChinese('丁 进入频道');snap()
      last.onerror();speakChinese('戊 离开频道');snap()
    }finally{
      Object.defineProperty(window,'speechSynthesis',{value:original,configurable:true})
    }
    return events
  })
  expect(queue).toEqual([
    ['甲 进入频道',0],
    ['甲 进入频道','乙 离开频道',0],
    ['甲 进入频道','乙 离开频道','丙 进入频道',0],
    ['甲 进入频道','乙 离开频道','丙 进入频道',0],
    ['甲 进入频道','乙 离开频道','丙 进入频道','丁 进入频道',0],
    ['甲 进入频道','乙 离开频道','丙 进入频道','丁 进入频道','戊 离开频道',0],
  ])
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
  await guest.getByRole('button',{name:'完成'}).click()
  if(process.env.QZ_UI_SCREENSHOT)await admin.screenshot({path:process.env.QZ_UI_SCREENSHOT})
  await admin.setViewportSize({width:390,height:800})
  await admin.getByRole('button',{name:'打开频道列表'}).click()
  await expect(admin.locator('aside')).toBeVisible()
  await admin.keyboard.press('Escape')
  await expect(admin.locator('aside')).not.toBeVisible()
  expect(await admin.evaluate(()=>document.documentElement.scrollWidth)).toBe(390)
  if(process.env.QZ_UI_SCREENSHOT)await admin.screenshot({path:process.env.QZ_UI_SCREENSHOT.replace('.png','-mobile.png')})
  console.log('Two-context channel workflow passed')
} finally {
  server.kill()
  await browser?.close()
}
