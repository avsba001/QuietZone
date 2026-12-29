import { createHmac } from 'node:crypto'

export function signLiveKitToken ({
  apiKey, apiSecret, room, identity, name = '',
  canPublish = false, canSubscribe = true, ttlSeconds = 12 * 60 * 60, now = Date.now(),
}) {
  if (!apiKey || !apiSecret || !room || !identity) throw new Error('LiveKit token fields are required')
  const seconds = Math.floor(now / 1000)
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const video = { roomJoin: true, room, canPublish, canSubscribe, canPublishData: false }
  if (canPublish) video.canPublishSources = ['microphone']
  const claims = { iss: apiKey, sub: identity, name, nbf: seconds - 5, exp: seconds + ttlSeconds, video }
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const unsigned = header + '.' + payload
  const signature = createHmac('sha256', apiSecret).update(unsigned).digest('base64url')
  return unsigned + '.' + signature
}
