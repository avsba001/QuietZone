export class QuietZoneApi {
  constructor ({ baseUrl, token, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.token = token
    this.fetchImpl = fetchImpl
  }

  async #request (path, options = {}) {
    const response = await this.fetchImpl(this.baseUrl + path, {
      ...options,
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    if (!response.ok) throw new Error('QuietZone ' + response.status + ': ' + text.trim())
    return text ? JSON.parse(text) : null
  }

  async snapshot () {
    return await this.#request('/api/tree')
  }

  async replaceBridgeMembers (members) {
    return await this.#request('/api/bridge/members', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + this.token,
      },
      body: JSON.stringify({ members }),
    })
  }
}
