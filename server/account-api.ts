import { isProviderKey, providers } from '../shared/chat.js'
import { cloudDatabase } from './database.js'
import { saveProviderKey, savedProviders } from './key-vault.js'
import { HttpError } from './provider.js'
import { isForeignRequest, readSession } from './session.js'

export function accountEndpoint(
  handler: (request: Request, db: Awaited<ReturnType<typeof cloudDatabase>>, owner: string, name: string, headers: Headers, scope: string, email: string | null) => Promise<Response>,
  scopeRequired = true,
) {
  return async (request: Request, getDatabase = cloudDatabase): Promise<Response> => {
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    try {
      if (isForeignRequest(request)) throw new HttpError(403, '請從本站操作。')
      const db = await getDatabase()
      const session = await readSession(db, request, headers, false)
      if (!session?.account || (scopeRequired && request.headers.get('x-lumina-session') !== session.scope)) {
        return Response.json({ code: 'SESSION_CHANGED', error: '請先登入或重新整理頁面。' }, { status: 401, headers })
      }
      return await handler(request, db, session.owner, session.account.name, headers, session.scope, session.account.email)
    } catch (error) {
      if (error instanceof HttpError) return Response.json({ error: error.message, code: error.code }, { status: error.status, headers })
      console.error('Account API failed', error instanceof Error ? error.name : 'UnknownError')
      return Response.json({ error: '服務暫時無法使用，請稍後再試。' }, { status: 503, headers })
    }
  }
}

export async function jsonBody(request: Request, maxLength = 56_000): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new HttpError(415, '請求格式無效。')
  const raw = await request.text()
  if (raw.length > maxLength) throw new HttpError(413, '請求內容過長。')
  const data: unknown = await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, '請求內容無效。')
  return data as Record<string, unknown>
}

export const handleKeys = accountEndpoint(async (request, db, owner, _name, headers) => {
  const provider = new URL(request.url).searchParams.get('provider')
  if (provider !== 'openai' && provider !== 'gemini') throw new HttpError(400, 'API 提供者無效。')
  if (request.method === 'PUT') {
    const { key } = await jsonBody(request)
    if (typeof key !== 'string' || !isProviderKey(provider, key)) throw new HttpError(400, providers[provider].keyFormatError)
    await saveProviderKey(db, owner, provider, key)
  } else if (request.method === 'DELETE') {
    await db.execute({ sql: 'DELETE FROM account_keys WHERE owner = ? AND provider = ?', args: [owner, provider] })
  } else {
    throw new HttpError(405, '不支援的操作。')
  }
  return Response.json({ savedKeys: await savedProviders(db, owner) }, { headers })
})
