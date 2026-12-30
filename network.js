import https from 'node:https'

export class SteamError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
export function fail(code, message) { throw new SteamError(code, message) }
export function hidden() {
  fail('NOT_VISIBLE', 'Steam 没有返回可见数据。请检查账号、资料及对应分项的隐私设置，不能据此推断数量为零。')
}
const hosts = new Set(['api.steampowered.com', 'store.steampowered.com', 'steamcommunity.com'])
const api = 'https://api.steampowered.com'
export function createClient({key = '', signal, get = https.get} = {}) {
  const agent = new https.Agent({keepAlive: true, maxSockets: 4})
  const timeout = AbortSignal.timeout(25000)
  const cancel = signal ? AbortSignal.any([signal, timeout]) : timeout

  async function request(url, auth, hops = 0) {
    if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.port || url.username || url.password ||
        (auth && url.origin !== api)) fail('REDIRECT', '已阻止意外的请求目标。')
    const headers = {'User-Agent': 'DSH-SteamLibrary/1.0', 'Accept-Encoding':'identity'}
    if (auth) {
      if (!key) fail('KEY_REQUIRED', '完整游戏库与精确时长需要 Steam Web API Key。可在本地配置，勿发到聊天。')
      if (!/^[a-f0-9]{32}$/i.test(key)) fail('KEY_FORMAT', '请检查本地 Steam Web API Key 格式。')
      headers['x-webapi-key'] = key
    }
    const res = await new Promise((resolve, reject) => {
      const req = get(url, {headers, agent, signal: cancel}, resolve)
      req.on('error', reject)
      req.setTimeout(12000, () => req.destroy(new Error('timeout')))
    })
    const status = res.statusCode
    if (status >= 300 && status < 400) {
      res.resume()
      if (auth || hops >= 4 || !res.headers.location) hidden()
      const next = new URL(res.headers.location, url)
      if (next.origin !== url.origin || next.pathname.startsWith('/login')) hidden()
      return request(next, false, hops + 1)
    }
    const result = res.headers['x-eresult']
    if (status !== 200 || (result && result !== '1')) {
      res.resume()
      if (status === 429 || result === '84') fail('RATE_LIMIT', 'Steam 请求频率受限，请稍后再试。')
      if (result === '15' || result === '21') hidden()
      if (status === 401 || status === 403)
        fail('DENIED', 'Steam 拒绝访问，请检查公开范围' + (auth ? '及本地 API Key' : '') + '。')
      fail('STEAM_ERROR', 'Steam 未能提供数据，HTTP ' + status + (result ? '，EResult ' + result : '') + '。')
    }
    const parts = []
    let size = 0
    for await (const chunk of res) {
      size += chunk.length
      if (size > 16 * 1024 * 1024) fail('TOO_LARGE', 'Steam 响应超过 16 MiB。')
      parts.push(chunk)
    }
    return {text: Buffer.concat(parts).toString('utf8'), result}
  }

  async function read(base, params = {}, auth = false, html = false) {
    const url = new URL(base)
    url.search = new URLSearchParams(params).toString()
    try {
      const {text, result} = await request(url, auth)
      if (html) return text
      try { return {data: JSON.parse(text), result} }
      catch { fail('BAD_RESPONSE', 'Steam 返回了无法识别的内容，请检查网络或稍后重试。') }
    } catch (e) {
      if (e instanceof SteamError) throw e
      fail('NETWORK', '无法连接 ' + url.hostname + '，请求超时、网络不可用或已取消。请稍后重试。')
    }
  }
  return {
    api: async (route, params, auth = true) => (await read(api + route, params, auth)).data,
    wishlist: id => read(api + '/IWishlistService/GetWishlist/v1/', {steamid:id}),
    page: (id, path = '', params = {l:'english'}) =>
      read('https://steamcommunity.com/profiles/' + id + '/' + path, params, false, true),
    search: async params => (await read('https://store.steampowered.com/api/storesearch/', params)).data,
    close: () => agent.destroy(),
  }
}
