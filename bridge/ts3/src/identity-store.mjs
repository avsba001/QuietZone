import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { generateIdentitySync, parseIdentity } from '@honeybbq/teamspeak/client'

export class IdentityStore {
  #file
  #map
  #loaded = false

  constructor (file) {
    this.#file = file
  }

  #load () {
    if (this.#loaded) return
    this.#loaded = true
    if (!existsSync(this.#file)) {
      this.#map = {}
      return
    }
    const parsed = JSON.parse(readFileSync(this.#file, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid TS3 identity store')
    this.#map = parsed
  }

  #save () {
    mkdirSync(dirname(this.#file), { recursive: true })
    const temporary = this.#file + '.tmp'
    writeFileSync(temporary, JSON.stringify(this.#map, null, 2) + '\n', { mode: 0o600 })
    renameSync(temporary, this.#file)
  }

  getOrCreate (key) {
    this.#load()
    if (Object.hasOwn(this.#map, key)) return parseIdentity(this.#map[key])
    const identity = generateIdentitySync(8)
    this.#map[key] = identity.export()
    this.#save()
    return identity
  }
}
