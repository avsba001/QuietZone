import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { QuietZoneApi } from '../src/quietzone.mjs'

test('QuietZoneApi uses bearer auth for bridge updates and reads the unauthenticated snapshot', async () => {
  const requests = []
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ method: req.method, url: req.url, auth: req.headers.authorization, body })
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/api/tree') res.end(JSON.stringify({ members: [], channels: [] }))
    else res.end(JSON.stringify({ ok: true }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const baseUrl = 'http://127.0.0.1:' + server.address().port
    const api = new QuietZoneApi({ baseUrl, token: 'secret-token' })
    await api.snapshot()
    await api.replaceBridgeMembers([{ id: 'ts3abc', name: 'TS3 C', channel: 1 }])
    assert.equal(requests[0].method, 'GET')
    assert.equal(requests[0].url, '/api/tree')
    assert.equal(requests[0].auth, undefined)
    assert.equal(requests[1].method, 'POST')
    assert.equal(requests[1].url, '/api/bridge/members')
    assert.equal(requests[1].auth, 'Bearer secret-token')
    assert.deepEqual(JSON.parse(requests[1].body), { members: [{ id: 'ts3abc', name: 'TS3 C', channel: 1 }] })
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
