import { findChatModel, isGeminiTextModel, providers, type ModelOption, type Provider } from '../shared/chat.js'
import { cloudDatabase } from './database.js'
import { resolveProviderKey } from './key-vault.js'
import { HttpError } from './provider.js'
import { isForeignRequest, readSession } from './session.js'

async function listModels(provider: Provider, key: string) {
  const openai = provider === 'openai'
  const url = new URL(openai
    ? 'https://api.openai.com/v1/models'
    : 'https://generativelanguage.googleapis.com/v1beta/models')
  const label = providers[provider].label
  const headers = new Headers(openai ? { Authorization: `Bearer ${key}` } : { 'x-goog-api-key': key })
  const signal = AbortSignal.timeout(7_000)
  const found = new Map<string, ModelOption & { created: number }>()
  const seenTokens = new Set<string>()
  let pageToken = ''
  do {
    if (!openai) {
      url.searchParams.set('pageSize', '100')
      if (pageToken) url.searchParams.set('pageToken', pageToken)
    }
    const response = await fetch(url, { headers, signal, redirect: 'error', cache: 'no-store' })
      .catch(() => { throw new HttpError(504, `無法連線到 ${label} 讀取模型清單，請稍後重試。`) })
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new HttpError(403, `無法讀取 ${label} 模型清單，請聯絡管理員確認伺服器 API 設定與專案權限。`)
    }
    if (response.status === 429) throw new HttpError(429, `${label} 的請求頻率已達上限，請稍後重試。`)
    const data = response.ok ? await response.json().catch(() => null) : null
    const items = openai ? data?.data : data?.models
    if (!Array.isArray(items)) throw new HttpError(502, `暫時無法取得 ${label} 的模型清單。`)
    for (const item of items) {
      const id = openai ? item?.id : typeof item?.name === 'string' && item.name.startsWith('models/') ? item.name.slice(7) : null
      const option = findChatModel(id)
      if (!option || option.provider !== provider) continue
      if (openai && typeof item.shutdown_date === 'number' && item.shutdown_date <= Date.now() / 1000) continue
      if (!openai && (!isGeminiTextModel(option.model) ||
          !Array.isArray(item.supportedGenerationMethods) || !item.supportedGenerationMethods.includes('generateContent'))) continue
      found.set(option.model, {
        id: option.model,
        label: !openai && typeof item.displayName === 'string' && item.displayName.trim() ? item.displayName : option.model,
        created: openai && typeof item.created === 'number' ? item.created : 0,
      })
    }
    pageToken = !openai && typeof data.nextPageToken === 'string' ? data.nextPageToken : ''
    if (pageToken) {
      if (seenTokens.has(pageToken) || seenTokens.size >= 20) throw new HttpError(502, `${label} 回傳的模型分頁無效，請稍後重試。`)
      seenTokens.add(pageToken)
    }
  } while (pageToken)

  const snapshot = (id: string) => /-\d{4}-\d{2}-\d{2}$/.test(id)
  return [...found.values()].sort((a, b) =>
    Number(snapshot(a.id)) - Number(snapshot(b.id)) || b.created - a.created ||
    b.id.localeCompare(a.id, 'en', { numeric: true })
  ).map(({ id, label }) => ({ id, label }))
}

export async function handleModels(request: Request, getDatabase = cloudDatabase) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  try {
    if (request.method !== 'GET') throw new HttpError(405, '不支援的操作。')
    if (isForeignRequest(request)) throw new HttpError(403, '請從本站操作。')
    const provider = new URL(request.url).searchParams.get('provider')
    if (provider !== 'openai' && provider !== 'gemini') throw new HttpError(400, 'API 提供者無效。')
    const db = await getDatabase()
    const session = await readSession(db, request, headers, false)
    if (!session || request.headers.get('x-lumina-session') !== session.scope) {
      return Response.json({ code: 'SESSION_CHANGED', error: '請重新整理頁面。' }, { status: 401, headers })
    }
    const key = await resolveProviderKey(request, db, session.owner, provider, Boolean(session.account))
    return Response.json({ models: await listModels(provider, key) }, { headers })
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers })
    return Response.json({ error: '暫時無法取得模型清單，請稍後再試。' }, { status: 503, headers })
  }
}
