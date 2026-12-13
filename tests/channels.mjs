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
  await admin.locator('.tree-member').filter({hasText:'Guest'}).click()
  await admin.getByLabel('目标频道').selectOption('4')
  await admin.getByText('移动',{exact:true}).click()
  await expect(guest.locator('footer strong')).toHaveText('协作室')
  await guest.getByText('退出',{exact:true}).click()
  await expect(admin.locator('.tree-member')).toHaveCount(1)
  expect((await third.request.post(url+'/api/join',{data:{}})).status()).toBe(200)
  await guest.getByRole('button',{name:'设置'}).click()
  await guest.getByLabel('外观').selectOption('light')
  await guest.getByRole('slider').fill('35')
  await guest.reload()
  await guest.getByRole('button',{name:'设置'}).click()
  await expect(guest.getByLabel('外观')).toHaveValue('light')
  await expect(guest.getByRole('slider')).toHaveValue('35')
  await guest.getByText('完成',{exact:true}).click()
  await expect(guest.locator('h1')).toHaveText('连接服务器')
  console.log('Two-context channel workflow passed')
} finally {
  server.kill()
  await browser?.close()
}
