// 前端异常 / 请求失败上报：写入 Worker 的 client_logs（D1），管理员在后台「客户端异常」页查看
const API = import.meta.env.VITE_API_URL || ''
const ENDPOINT = `${API}/api/client-log`
const SID_KEY = 'client_sid'

const sessionId = (() => {
  try {
    let s = sessionStorage.getItem(SID_KEY)
    if (!s) {
      s = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
      sessionStorage.setItem(SID_KEY, s)
    }
    return s
  } catch {
    return ''
  }
})()

const recent = new Map()

const shouldSkip = (key) => {
  const now = Date.now()
  const last = recent.get(key) || 0
  if (now - last < 30000) return true
  recent.set(key, now)
  if (recent.size > 120) {
    for (const [k, v] of recent) if (now - v > 30000) recent.delete(k)
  }
  return false
}

export const reportClientEvent = (kind, data = {}) => {
  try {
    const payload = JSON.stringify({
      kind,
      level: data.level || 'error',
      message: String(data.message || '').slice(0, 500),
      detail: String(data.detail || '').slice(0, 1500),
      url: String(data.url || '').slice(0, 300),
      method: data.method || '',
      status: Number.isFinite(Number(data.status)) ? Number(data.status) : null,
      rid: data.rid || '',
      session: sessionId,
      user_email: data.userEmail || ''
    })
    const key = `${kind}|${data.status || ''}|${data.url || ''}|${String(data.message || '').slice(0, 80)}`
    if (shouldSkip(key)) return
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {})
  } catch {
    /* 上报失败时静默，避免影响主流程 */
  }
}

let installed = false

export const installClientLogging = () => {
  if (installed || typeof window === 'undefined') return
  installed = true

  // 只做旁路记录，不改写请求头（避免给跨域 GET 增加预检、影响弱网/受限网络）
  const origFetch = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : (input && input.url) || ''
    const isApi = Boolean(API) && rawUrl.startsWith(API) && !rawUrl.includes('/api/client-log')
    const method = (init && init.method) || (input && input.method) || 'GET'
    const rid = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    try {
      const res = await origFetch(input, init)
      if (isApi && !res.ok) {
        let snippet = ''
        try {
          snippet = (await res.clone().text()).slice(0, 300)
        } catch {
          /* ignore */
        }
        reportClientEvent('http_error', {
          message: `HTTP ${res.status}`,
          detail: snippet,
          url: rawUrl,
          method,
          status: res.status,
          rid
        })
      }
      return res
    } catch (error) {
      if (isApi) {
        reportClientEvent('fetch_error', {
          message: error && error.message ? error.message : '网络请求失败',
          detail: 'fetch rejected：网络中断、被拦截或跨域/CORS 失败',
          url: rawUrl,
          method,
          rid
        })
      }
      throw error
    }
  }

  window.addEventListener('error', (event) => {
    reportClientEvent('js_error', {
      message: event.message || 'JavaScript 错误',
      detail: `${event.filename || ''}:${event.lineno || 0}:${event.colno || 0}\n${event.error && event.error.stack ? event.error.stack : ''}`,
      url: location ? location.href : ''
    })
  })

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    reportClientEvent('promise_error', {
      message: (reason && reason.message) || String(reason || '未处理的 Promise 拒绝'),
      detail: reason && reason.stack ? reason.stack : '',
      url: location ? location.href : ''
    })
  })
}
