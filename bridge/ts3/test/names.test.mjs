import test from 'node:test'
import assert from 'node:assert/strict'
import { memberIdForTs3, bridgeNickname } from '../src/names.mjs'

test('TS3 member id is stable, filesystem-free and has no dash for LiveKit identity parsing', () => {
  const a = memberIdForTs3('uid-c')
  const b = memberIdForTs3('uid-d')
  assert.match(a, /^ts3[a-f0-9]{32}$/)
  assert.equal(a, memberIdForTs3('uid-c'))
  assert.notEqual(a, b)
  assert.ok(!a.includes('-'))
})

test('TS3 nickname is trimmed, single-line and bounded to 24 code points', () => {
  assert.equal(bridgeNickname('  TS3 C  '), 'TS3 C')
  assert.equal(bridgeNickname('a\u0000b\r\nc'), 'a b c')
  assert.equal(Array.from(bridgeNickname('😀'.repeat(30))).length, 24)
  assert.equal(bridgeNickname(' \n\t '), 'TS3 User')
})
