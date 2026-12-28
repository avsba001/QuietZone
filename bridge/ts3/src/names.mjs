import { createHash } from 'node:crypto'

export function memberIdForTs3 (uid) {
  if (uid === undefined || uid === null || String(uid) === '') throw new TypeError('TS3 uid is required')
  return 'ts3' + createHash('sha256').update(String(uid), 'utf8').digest('hex').slice(0, 32)
}

export function bridgeNickname (name) {
  const clean = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return 'TS3 User'
  return Array.from(clean).slice(0, 24).join('')
}
