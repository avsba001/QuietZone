import { IdentityStore } from './identity-store.mjs'
import { QuietZoneApi } from './quietzone.mjs'
import { PresenceBridge } from './bridge.mjs'
import { TeamspeakGateway } from './ts3-gateway.mjs'
import { pathToFileURL } from 'node:url'

function required (env, name) {
  const value = env[name]?.trim()
  if (!value) throw new Error(name + ' is required')
  return value
}

export function configFromEnv (env = process.env) {
  const channelId = Number(required(env, 'QUIETZONE_BRIDGE_CHANNEL'))
  if (!Number.isSafeInteger(channelId) || channelId < 1) throw new Error('QUIETZONE_BRIDGE_CHANNEL must be a positive integer')
  const intervalMs = Number(env.QUIETZONE_BRIDGE_INTERVAL_MS || 1000)
  if (!Number.isFinite(intervalMs) || intervalMs < 100) throw new Error('QUIETZONE_BRIDGE_INTERVAL_MS is invalid')
  return {
    quietzoneUrl: env.QUIETZONE_URL || 'http://127.0.0.1:8445',
    bridgeToken: required(env, 'QUIETZONE_BRIDGE_TOKEN'),
    channelId,
    intervalMs,
    ts3Address: env.TS3_ADDR || '127.0.0.1:9987',
    ts3ServerPassword: env.TS3_SERVER_PASSWORD || '',
    ts3DefaultChannel: env.TS3_DEFAULT_CHANNEL || '',
    identityFile: env.TS3_IDENTITY_FILE || 'data/ts3-identities.json',
  }
}

async function main () {
  const config = configFromEnv()
  const quietzone = new QuietZoneApi({ baseUrl: config.quietzoneUrl, token: config.bridgeToken })
  const gateway = new TeamspeakGateway({
    address: config.ts3Address,
    identityStore: new IdentityStore(config.identityFile),
    serverPassword: config.ts3ServerPassword,
    defaultChannel: config.ts3DefaultChannel,
  })
  const bridge = new PresenceBridge({ quietzone, gateway, channelId: config.channelId })
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  console.log('TS3 bridge presence slice started for channel', config.channelId)
  try {
    await bridge.run(controller.signal, config.intervalMs)
  } finally {
    await bridge.stop().catch(error => console.error('TS3 bridge cleanup failed:', error?.message || error))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1 })
}
