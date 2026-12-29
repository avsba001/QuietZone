import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { signLiveKitToken } from '../src/livekit-token.mjs'

test('LiveKit bridge token has signed room/identity claims and scoped grants', () => {
  const token = signLiveKitToken({
    apiKey: 'testkey', apiSecret: 'secret', room: 'quietzone-1', identity: 'ts3abc-0',
    name: 'TS3 C', canPublish: true, canSubscribe: false, ttlSeconds: 60, now: 1_000_000,
  })
  const [header, payload, signature] = token.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), { alg: 'HS256', typ: 'JWT' })
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
  assert.equal(claims.iss, 'testkey')
  assert.equal(claims.sub, 'ts3abc-0')
  assert.equal(claims.name, 'TS3 C')
  assert.equal(claims.exp, 1060)
  assert.deepEqual(claims.video, {
    roomJoin: true, room: 'quietzone-1', canPublish: true, canSubscribe: false,
    canPublishData: false, canPublishSources: ['microphone'],
  })
  const expected = createHmac('sha256', 'secret').update(header + '.' + payload).digest('base64url')
  assert.equal(signature, expected)
})

test('observer token cannot publish and has no microphone source grant', () => {
  const claims = JSON.parse(Buffer.from(signLiveKitToken({
    apiKey: 'testkey', apiSecret: 'secret', room: 'quietzone-1', identity: 'bridge-x',
    canPublish: false, canSubscribe: true, ttlSeconds: 60, now: 1_000_000,
  }).split('.')[1], 'base64url').toString())
  assert.equal(claims.video.canPublish, false)
  assert.equal(claims.video.canSubscribe, true)
  assert.equal(claims.video.canPublishSources, undefined)
})
