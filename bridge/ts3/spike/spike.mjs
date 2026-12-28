import { Codec } from '@honeybbq/teamspeak'
import { Client, generateIdentitySync } from '@honeybbq/teamspeak/client'

const ADDR = process.env.TEAMSPEAK_ADDR || '127.0.0.1:9987'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const FRAME = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])

async function connectWithRetry(name) {
  let lastError
  for (let attempt = 1; attempt <= 20; attempt++) {
    const client = new Client(generateIdentitySync(8), ADDR, name, { reconnect: undefined })
    try {
      await client.connect({ signal: AbortSignal.timeout(8000) })
      await client.view.whenReady({ signal: AbortSignal.timeout(8000) })
      return client
    } catch (error) {
      lastError = error
      await client.disconnect().catch(() => {})
      if (attempt === 1 || attempt === 20) console.error(`${name}: connect attempt ${attempt} failed: ${error?.message || error}`)
      await sleep(1500)
    }
  }
  throw lastError
}

async function waitFor(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) return false
    await sleep(20)
  }
  return true
}

const names = ['qz-web-a', 'qz-web-b', 'qz-ts3-c', 'qz-ts3-d']
const clients = []
try {
  for (const name of names) {
    clients.push(await connectWithRetry(name))
    await sleep(800)
  }
  const summary = clients.map((client, i) => ({
    name: names[i],
    clientID: client.clientID,
    channelID: String(client.channelID),
    session: client.session,
    maxClients: client.view.server.maxClients == null ? null : String(client.view.server.maxClients),
  }))
  console.log('connected:', JSON.stringify(summary))
  const uniqueIDs = new Set(summary.map(client => client.clientID))
  if (uniqueIDs.size !== clients.length) throw new Error('each client must have its own TeamSpeak client id')
  if (clients.some(client => client.channelID === 0n)) throw new Error('a client did not join a channel')

  const heard = new Map(names.map(name => [name, new Map(names.map(n => [n, 0]))]))
  const stops = clients.map((client, i) => client.on('voiceData', event => {
    if (event.whisper) return
    const from = clients.findIndex(candidate => candidate.clientID === event.clientID)
    if (from < 0) return
    const row = heard.get(names[i])
    row.set(names[from], row.get(names[from]) + 1)
  }))
  try {
    const senders = [clients[0], clients[2]]
    for (let i = 0; i < 8; i++) {
      for (const sender of senders) sender.sendVoice(FRAME, Codec.OpusVoice)
      await sleep(20)
    }
    const ok = await waitFor(() => [1, 3].every(listener => [0, 2].every(sender => (heard.get(names[listener])?.get(names[sender]) || 0) >= 4)))
    console.log('voice matrix:', JSON.stringify(Object.fromEntries([...heard].map(([name, row]) => [name, Object.fromEntries(row)]))))
    if (!ok) throw new Error('voice frames were not relayed separately for both speakers to both listeners')
    for (const senderIndex of [0, 2]) {
      const self = heard.get(names[senderIndex])?.get(names[senderIndex]) || 0
      if (self !== 0) throw new Error(`sender ${names[senderIndex]} heard its own voice`)
    }
    for (const sender of senders) sender.sendVoice(new Uint8Array(0), Codec.OpusVoice)
  } finally {
    for (const stop of stops) stop()
  }
  console.log('SPIKE PASS: four independent TS3 identities relayed voice with per-speaker attribution')
} catch (error) {
  console.error(error)
  const details = String(error?.stack || error).replace(/%/g, '%25').replace(/\r?\n/g, ' | ').slice(0, 4000)
  console.log(`::error title=TS3 spike::${details}`)
  process.exitCode = 1
} finally {
  await Promise.allSettled(clients.map(client => client.disconnect()))
}
