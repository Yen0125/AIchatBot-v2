import type { Client, Row } from '@libsql/client'
import { findRequestModel, maxImageRequestLength, maxMessageLength, type ChatSession, type Conversation, type Message, type Model } from '../shared/chat.js'
import { googleSignInEnabled } from './auth.js'
import { chatGPTSignInEnabled } from './auth-openai.js'
import { cloudDatabase } from './database.js'
import { askGemini } from './gemini.js'
import { askOpenAI } from './openai.js'
import { generateChatImage, imageMetadata, prepareImage, readUploadedImage, writeImage } from './images.js'
import { HttpError } from './provider.js'
import { isForeignRequest, readSession } from './session.js'
import { keyVaultEnabled, parseProviders, providersQuery, resolveProviderKey, savedProviders, serverProviders } from './key-vault.js'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

function conversation(row: Row): Conversation {
  return { id: String(row.id), title: String(row.title), model: row.model as Model, updatedAt: String(row.updated_at) }
}

function message(row: Row): Message {
  return { id: String(row.id), role: row.role as Message['role'], content: String(row.content), image: imageMetadata(row, 'image_id', 'mime_type') }
}

async function readChat(db: Client, owner: string, id: string, page = false, before = Number.MAX_SAFE_INTEGER) {
  const [summary, history] = await db.batch([
    { sql: 'SELECT * FROM conversations WHERE owner = ? AND id = ?', args: [owner, id] },
    { sql: `SELECT m.position, m.id, m.role, m.content, i.id AS image_id, i.mime_type FROM messages m LEFT JOIN chat_images i
      ON i.owner = m.owner AND i.conversation_id = m.conversation_id AND i.message_id = m.id
      WHERE m.owner = ? AND m.conversation_id = ? ${page ? 'AND m.position < ? ORDER BY m.position DESC LIMIT 41' : 'ORDER BY m.position'}`,
      args: page ? [owner, id, before] : [owner, id] },
  ], 'read')
  const row = summary.rows[0]
  if (!row) return
  const rows = page ? history.rows.slice(0, 40).reverse() : history.rows
  return { ...conversation(row), revision: Number(row.revision), messages: rows.map(message),
    ...(page ? { before: history.rows.length > 40 ? Number(rows[0].position) : null } : {}) }
}

async function readTurnContext(db: Client, owner: string, id: string, turnId: string) {
  const [summary, recent] = await db.batch([
    { sql: `SELECT c.*, EXISTS (SELECT 1 FROM messages WHERE owner = c.owner AND conversation_id = c.id AND id = ?) AS duplicate
      FROM conversations c WHERE owner = ? AND id = ?`, args: [turnId, owner, id] },
    { sql: 'SELECT id, role, content FROM messages WHERE owner = ? AND conversation_id = ? ORDER BY position DESC LIMIT 24', args: [owner, id] },
  ], 'read')
  const row = summary.rows[0]
  if (row) return { ...conversation(row), revision: Number(row.revision), duplicate: Boolean(row.duplicate), messages: recent.rows.reverse().map(message) }
}

async function send(request: Request, db: Client, owner: string, id: string, signedIn: boolean, delta: boolean) {
  const raw = await request.text()
  if (raw.length > maxImageRequestLength) throw new HttpError(413, '訊息或圖片超過大小上限。')
  let body: { content?: unknown; model?: unknown; turnId?: unknown; isNew?: unknown; image?: unknown }
  try {
    body = JSON.parse(raw)
    if (!body || typeof body !== 'object') throw new Error()
  } catch {
    throw new HttpError(400, '無法讀取訊息內容。')
  }
  const photo = readUploadedImage(body.image)
  const selected = findRequestModel(body.model)
  const text = typeof body.content === 'string' ? body.content.trim() : ''
  const content = text || (photo && !selected?.generateImage ? '請描述這張圖片。' : '')
  const turnId = typeof body.turnId === 'string' && uuid.test(body.turnId) ? body.turnId : ''
  if (!content || content.length > maxMessageLength || !selected || !turnId || typeof body.isNew !== 'boolean') {
    throw new HttpError(400, '請確認訊息內容、模型和長度。')
  }
  const { provider, model } = selected
  const key = await resolveProviderKey(request, db, owner, provider, signedIn)

  const previous = delta ? await readTurnContext(db, owner, id, turnId) : await readChat(db, owner, id)
  if (!previous && !body.isNew) throw new HttpError(404, '找不到這筆對話。')
  if (previous && 'duplicate' in previous && previous.duplicate) {
    return { id, title: previous.title, updatedAt: previous.updatedAt, model: previous.model, revision: previous.revision, messages: [], reload: true }
  }
  if (!delta && previous?.messages.some(item => item.id === turnId)) return previous

  const history = previous?.messages ?? []
  const imageContext = { owner, teamId: null, conversationId: id }
  const upload = photo && prepareImage(photo, { ...imageContext, messageId: turnId })
  const user: Message = { id: turnId, role: 'user', content, image: upload?.attachment }
  const input = [...history.slice(-24), user].map(({ role, content }) => ({ role, content }))
  const generated = selected.generateImage ? await generateChatImage(provider, key, content, photo) : undefined
  const answer = generated ? '已生成圖片。' : provider === 'gemini'
    ? await askGemini(key, model, input, undefined, photo) : await askOpenAI(key, model, input, undefined, photo)
  const replyId = `${turnId}-reply`
  const output = generated && prepareImage(generated, { ...imageContext, messageId: replyId })
  const assistant: Message = { id: replyId, role: 'assistant', content: answer, image: output?.attachment }
  const updatedAt = new Date().toISOString()
  const title = previous?.title ?? Array.from(content.replace(/\s+/g, ' ')).slice(0, 38).join('')
  const revision = previous?.revision ?? 0
  const advance = previous
      ? {
        sql: 'UPDATE conversations SET model = ?, updated_at = ?, revision = revision + 1 WHERE owner = ? AND id = ? AND revision = ?',
        args: [model, updatedAt, owner, id, revision],
      }
      : {
        sql: 'INSERT INTO conversations (owner, id, title, model, updated_at, revision) VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT DO NOTHING',
        args: [owner, id, title, model, updatedAt],
      }
  // changes() refers to the immediately preceding statement in this batch.
  // A lost revision check skips both inserts in the same atomic write.
  const statements = [advance, ...[user, assistant].map((item, index) => ({
    sql: 'INSERT INTO messages (owner, conversation_id, position, id, role, content) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1',
    args: [owner, id, revision * 2 + index, item.id, item.role, item.content],
  }))]
  const conflict = () => new HttpError(409, '對話已在其他分頁變更，請重新開啟對話後再試。')
  if (upload || output) {
    const transaction = await db.transaction('write')
    try {
      const [write] = await transaction.batch(statements)
      if (!write.rowsAffected) throw conflict()
      if (upload) await writeImage(transaction, upload)
      if (output) await writeImage(transaction, output)
      await transaction.commit()
    } finally {
      transaction.close()
    }
  } else {
    const [write] = await db.batch(statements, 'write')
    if (!write.rowsAffected) throw conflict()
  }
  return { id, title, updatedAt, model, messages: delta ? [user, assistant] : [...history, user, assistant],
    ...(delta ? { revision: revision + 1 } : {}) }
}

export async function handleChat(request: Request, getDatabase = cloudDatabase, localTestEnabled = false): Promise<Response> {
  const url = new URL(request.url)
  const id = url.searchParams.get('id')
  const headers = new Headers({ 'Cache-Control': 'no-store' })

  try {
    const method = request.method
    if (!['GET', 'POST', 'DELETE'].includes(method)) throw new HttpError(405, '不支援的操作。')
    if (isForeignRequest(request)) throw new HttpError(403, '請從本站操作。')
    if (id !== null && !uuid.test(id)) throw new HttpError(400, '對話識別碼無效。')

    const db = await getDatabase()
    const isList = method === 'GET' && !id
    const pagedList = isList && url.searchParams.get('view') === 'list'
    const afterTime = url.searchParams.get('afterTime')
    const afterId = url.searchParams.get('afterId')
    const continuation = pagedList && (afterTime !== null || afterId !== null)
    if (continuation && (!afterTime || afterTime.length > 128 || !afterId || afterId.length > 128)) {
      throw new HttpError(400, '對話清單頁碼無效。')
    }
    const bootstrap = isList && !continuation
    const session = await readSession(db, request, headers, bootstrap)
    if (!session || (!bootstrap && request.headers.get('x-lumina-session') !== session.scope)) {
      return Response.json({ code: 'SESSION_CHANGED', error: '登入狀態已變更，請重新整理頁面。' }, { status: 401, headers })
    }
    const { owner, account, scope } = session
    if (isList) {
      const vault = Boolean(account) && keyVaultEnabled()
      const info: ChatSession = {
        account, scope, googleEnabled: googleSignInEnabled(request), chatGPTEnabled: chatGPTSignInEnabled(request),
        localTestEnabled, savedKeys: [], serverKeys: serverProviders(), keyVaultEnabled: vault,
      }
      if (url.searchParams.get('view') === 'session') {
        if (vault) info.savedKeys = await savedProviders(db, owner)
        return Response.json({ session: info }, { headers })
      }
      const listQuery = {
        sql: `SELECT id, title, model, updated_at FROM conversations WHERE owner = ?
          ${continuation ? 'AND (updated_at, id) < (?, ?)' : ''}
          ORDER BY updated_at DESC, id DESC ${pagedList ? 'LIMIT 33' : ''}`,
        args: continuation ? [owner, afterTime!, afterId!] : [owner],
      }
      const [list, keys] = vault && !continuation ? await db.batch([listQuery, providersQuery(owner)], 'read') : [await db.execute(listQuery)]
      if (keys) info.savedKeys = parseProviders(keys)
      const conversations = (pagedList ? list.rows.slice(0, 32) : list.rows).map(conversation)
      const last = conversations.at(-1)
      const next = pagedList && list.rows.length > 32 && last ? { updatedAt: last.updatedAt, id: last.id } : null
      return Response.json({ ...(continuation ? {} : { session: info }), conversations, ...(pagedList ? { next } : {}) }, { headers })
    }
    if (!id) throw new HttpError(400, '缺少對話識別碼。')

    if (method === 'GET') {
      const page = url.searchParams.get('view') === 'page'
      const cursor = url.searchParams.get('before')
      if (cursor !== null && (!page || !/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)))) {
        throw new HttpError(400, '訊息頁碼無效。')
      }
      const chat = await readChat(db, owner, id, page, cursor === null ? undefined : Number(cursor))
      if (!chat) throw new HttpError(404, '找不到這筆對話。')
      return Response.json(chat, { headers })
    }
    if (method === 'POST') {
      if (!request.headers.get('content-type')?.includes('application/json')) throw new HttpError(415, '訊息格式無效。')
      return Response.json(await send(request, db, owner, id, Boolean(account), url.searchParams.get('view') === 'turn'), { headers })
    }

    await db.batch([
      { sql: 'DELETE FROM chat_image_chunks WHERE image_id IN (SELECT id FROM chat_images WHERE owner = ? AND conversation_id = ?)', args: [owner, id] },
      { sql: 'DELETE FROM chat_images WHERE owner = ? AND conversation_id = ?', args: [owner, id] },
      { sql: 'DELETE FROM messages WHERE owner = ? AND conversation_id = ?', args: [owner, id] },
      { sql: 'DELETE FROM conversations WHERE owner = ? AND id = ?', args: [owner, id] },
    ], 'write')
    return new Response(null, { status: 204, headers })
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message, code: error.code }, { status: error.status, headers })
    console.error('Chat service failed', error instanceof Error ? error.name : 'UnknownError')
    return Response.json({ error: '聊天服務暫時無法使用，請檢查資料庫設定或稍後再試。' }, { status: 503, headers })
  }
}
