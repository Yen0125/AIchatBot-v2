export class ChatError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

const EMBED_ACCOUNT_KEY = 'moru-embed-token'
const EMBED_GUEST_KEY = 'moru-embed-guest'
const embedded = typeof window !== 'undefined' && window.self !== window.top

function readSessionValue(key: string) {
  try {
    return sessionStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function writeSessionValue(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch {
    // Storage can be blocked in strict embedded browsing contexts.
  }
}

export function getEmbedAccountToken() {
  return embedded ? readSessionValue(EMBED_ACCOUNT_KEY) : ''
}

export function setEmbedAccountToken(token: string) {
  if (!embedded) return
  writeSessionValue(EMBED_ACCOUNT_KEY, token)
}

export function clearEmbedTokens() {
  if (!embedded) return
  writeSessionValue(EMBED_ACCOUNT_KEY, '')
  writeSessionValue(EMBED_GUEST_KEY, '')
}

export async function chatApi<T>(id?: string, init?: RequestInit, query: Record<string, string> = {}): Promise<T> {
  const params = new URLSearchParams(query)
  if (id) params.set('id', id)
  return requestJson<T>(params.size ? `/api/chat?${params}` : '/api/chat', init)
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (embedded) {
    headers.set('X-Lumina-Embed', '1')
    const accountToken = readSessionValue(EMBED_ACCOUNT_KEY)
    const guestToken = readSessionValue(EMBED_GUEST_KEY)
    if (accountToken) headers.set('X-Lumina-Embed-Token', accountToken)
    else if (guestToken) headers.set('X-Lumina-Embed-Guest', guestToken)
  }

  let response: Response
  try {
    response = await fetch(url, { ...init, headers })
  } catch {
    throw new ChatError(0, '連線中斷，請確認網路後再試。')
  }
  if (embedded) {
    if (response.headers.get('X-Lumina-Clear-Embed-Token') === '1') writeSessionValue(EMBED_ACCOUNT_KEY, '')
    const issuedGuest = response.headers.get('X-Lumina-Embed-Guest-Issue')
    if (issuedGuest) writeSessionValue(EMBED_GUEST_KEY, issuedGuest)
  }
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new ChatError(response.status, data?.error ?? '無法連線到聊天服務。', data?.code)
  return data as T
}

export async function accountApi<T>(url: string, scope: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set('X-Lumina-Session', scope)
  try {
    return await requestJson<T>(url, { ...init, headers })
  } catch (error) {
    if (error instanceof ChatError && error.code === 'SESSION_CHANGED') {
      clearEmbedTokens()
      window.location.reload()
    }
    throw error
  }
}
