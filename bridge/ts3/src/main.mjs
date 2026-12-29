import { IdentityStore } from './identity-store.mjs'
import { QuietZoneApi } from './quietzone.mjs'
import { PresenceBridge } from './bridge.mjs'
import { TeamspeakGateway } from './ts3-gateway.mjs'
import { pathToFileURL } from 'node:url'
import { AudioBridge } from './audio-bridge.mjs'
import { dispose } from '@livekit/rtc-node'
import { TeamspeakQuery } from './ts3-query.mjs'
import { ChannelSync } from './channel-sync.mjs'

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
  const ts3QueryPort = Number(env.TS3_QUERY_PORT || 10011)
  if (!Number.isSafeInteger(ts3QueryPort) || ts3QueryPort < 1 || ts3QueryPort > 65535) throw new Error('TS3_QUERY_PORT is invalid')
  const livekitUrl = env.QUIETZONE_LIVEKIT_URL?.trim() || ''
  const livekitApiKey = env.LIVEKIT_API_KEY?.trim() || ''
  const livekitApiSecret = env.LIVEKIT_API_SECRET?.trim() || ''
  if ((livekitUrl || livekitApiKey || livekitApiSecret) && !(livekitUrl && livekitApiKey && livekitApiSecret)) {
    throw new Error('QUIETZONE_LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set together')
  }
  return {
    quietzoneUrl: env.QUIETZONE_URL || 'http://127.0.0.1:8445',
    bridgeToken: required(env, 'QUIETZONE_BRIDGE_TOKEN'),
    channelId,
    intervalMs,
    ts3Address: env.TS3_ADDR || '127.0.0.1:9987',
    ts3ServerPassword: env.TS3_SERVER_PASSWORD || '',
    ts3DefaultChannel: env.TS3_DEFAULT_CHANNEL || '',
    identityFile: env.TS3_IDENTITY_FILE || 'data/ts3-identities.json',
    channelMapFile: env.TS3_CHANNEL_MAP_FILE || 'data/ts3-channels.json',
    ts3Query: {
      host: env.TS3_QUERY_HOST || '127.0.0.1',
      port: ts3QueryPort,
      username: env.TS3_QUERY_USER || 'serveradmin',
      password: required(env, 'TS3_QUERY_PASSWORD'),
    },
    livekit: livekitUrl ? { url: livekitUrl, apiKey: livekitApiKey, apiSecret: livekitApiSecret } : null,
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
  const query = new TeamspeakQuery(config.ts3Query)
  const channelSync = new ChannelSync({ query, mapFile: config.channelMapFile })
  const bridge = new PresenceBridge({ quietzone, gateway, channelId: config.channelId, channelSync })
  const audio = config.livekit
    ? new AudioBridge({
        presence: bridge,
        livekitUrl: config.livekit.url,
        apiKey: config.livekit.apiKey,
        apiSecret: config.livekit.apiSecret,
      })
    : null
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  console.log('TS3 bridge started (multi-channel mirror)', audio ? '(presence + audio)' : '(presence only)')
  try {
    if (audio) {
      await audio.start()
      bridge.afterTick = () => audio.sync()
    }
    await bridge.run(controller.signal, config.intervalMs)
  } finally {
    await audio?.stop().catch(error => console.error('TS3 audio cleanup failed:', error?.message || error))
    await bridge.stop().catch(error => console.error('TS3 bridge cleanup failed:', error?.message || error))
    await query.close().catch(() => {})
    if (audio) await dispose().catch(() => {})
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1 })
}
