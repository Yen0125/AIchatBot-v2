import { randomUUID } from 'node:crypto'
import type { Client, InStatement, Row, Transaction } from '@libsql/client'
import { imageModelLabels, imageModels, maxUploadImageBytes, type ChatImage, type Provider } from '../shared/chat.js'
import { cloudDatabase } from './database.js'
import { HttpError } from './provider.js'
import { authorizeTeamFlowTeam } from './teamflow-link.js'
import { isForeignRequest, readSession } from './session.js'

export interface Raster {
  mimeType: string
  bytes: Buffer
}

function decodeImage(data: unknown, mimeType: unknown, output = false): Raster {
  const limit = output ? 3 * 1024 * 1024 : maxUploadImageBytes
  const normalized = typeof data === 'string' ? (output ? data.replace(/\s+/g, '') : data) : ''
  if (!normalized || normalized.length > Math.ceil(limit / 3) * 4) {
    throw new HttpError(output ? 502 : 413, output ? '生成的圖片太大，請重試。' : '圖片大小上限為 2 MB。')
  }
  const bytes = Buffer.from(normalized, 'base64')
  if (bytes.length > limit) throw new HttpError(output ? 502 : 413, '圖片大小超過上限。')
  const valid = bytes.length >= 12 && bytes.toString('base64') === normalized && (
    (mimeType === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ||
    (mimeType === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff') ||
    (mimeType === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
  )
  if (!valid) throw new HttpError(output ? 502 : 415, output ? '圖片服務回傳了無法開啟的圖片。' : '請上傳有效的 PNG、JPEG 或 WebP 圖片。')
  return { mimeType: mimeType as string, bytes }
}

export function readUploadedImage(value: unknown) {
  if (value === undefined) return
  const match = typeof value === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(value)
  if (!match) throw new HttpError(415, '請上傳 PNG、JPEG 或 WebP 圖片。')
  return decodeImage(match[2], match[1])
}

export function imageDataUrl(image: Raster) {
  return `data:${image.mimeType};base64,${image.bytes.toString('base64')}`
}

interface UpstreamImageError {
  code?: string
  type?: string
  message?: string
  details?: {
    reason?: string
    retryDelay?: string
    violations?: { quotaId?: string; quotaMetric?: string; quotaValue?: number | string }[]
  }[]
}

function imageRequestError(response: Response, provider: Provider, error?: UpstreamImageError) {
  const label = `${imageModelLabels[provider]}（${imageModels[provider]}）`
  const codes = [error?.code, error?.type]
  const details = Array.isArray(error?.details) ? error.details : []
  const violations = details.flatMap(detail => Array.isArray(detail?.violations) ? detail.violations : [])
  const text = typeof error?.message === 'string' ? error.message : ''
  const billingError = codes.some(code => code && ['insufficient_quota', 'billing_hard_limit_reached', 'billing_not_active', 'organization_spend_limit_exceeded'].includes(code))
    || details.some(detail => detail?.reason === 'BILLING_DISABLED' || detail?.reason === 'BILLING_NOT_ACTIVE')
  if (billingError) return new HttpError(response.status, `${label} 的 API 餘額或計費上限不足，請查看專案的用量和計費設定。`)
  if (response.status === 401 || details.some(detail => detail?.reason === 'API_KEY_INVALID')) {
    return new HttpError(401, `${label} 的服務金鑰無效，請聯絡管理員檢查設定。`)
  }
  if (response.status === 429) {
    if (violations.some(item => item?.quotaValue === 0 || item?.quotaValue === '0') || /\blimit\s*:\s*0(?![\d.])/i.test(text)) {
      return new HttpError(429, `${label} 的圖片生成額度為 0。請確認 API 專案有啟用支援圖片生成的方案與計費。`)
    }
    if (violations.some(item => /per.?day|daily/i.test(`${item?.quotaId ?? ''} ${item?.quotaMetric ?? ''}`))) {
      return new HttpError(429, `${label} 已達每日圖片生成額度，請等待額度重設或使用其他有額度的圖片服務。`)
    }
    const retryHeader = response.headers.get('Retry-After')
    const delayText = details.find(detail => typeof detail?.retryDelay === 'string')?.retryDelay
    const seconds = retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader)
      : delayText && /^\d+(?:\.\d+)?s$/.test(delayText) ? Math.ceil(Number(delayText.slice(0, -1))) : 0
    if (seconds > 0 && seconds <= 3600) {
      return new HttpError(429, `${label} 暫時限制圖片請求，請等至少 ${seconds} 秒再試。`)
    }
    if (codes.some(code => code === 'rate_limit_exceeded' || code === 'rate_limit_error' || code === 'slow_down')
      || violations.some(item => /per.?minute/i.test(`${item?.quotaId ?? ''} ${item?.quotaMetric ?? ''}`))) {
      return new HttpError(429, `${label} 的圖片生成請求過於頻繁，請稍等再試。`)
    }
    return new HttpError(429, `${label} 拒絕這次圖片請求，請查看該 API 專案的圖片額度與頻率上限。`)
  }
  if (response.status === 403 || response.status === 404) return new HttpError(403, `${label} 無法在目前的 API 專案使用，請檢查模型權限。`)
  if (response.status === 400) return new HttpError(422, `${label} 無法處理這次要求，請檢查提示詞或參考圖片。`)
  return new HttpError(502, `${label} 暫時無法生成圖片，請稍後再試。`)
}

export async function generateChatImage(provider: Provider, key: string, prompt: string, reference?: Raster) {
  const openai = provider === 'openai'
  const response = await fetch(openai
    ? `https://api.openai.com/v1/images/${reference ? 'edits' : 'generations'}`
    : `https://generativelanguage.googleapis.com/v1beta/models/${imageModels.gemini}:generateContent`, {
    method: 'POST',
    headers: openai ? { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
      : { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(openai
      ? { model: imageModels.openai, prompt, size: '1024x1024', quality: 'low', output_format: 'webp', ...(reference ? { images: [{ image_url: imageDataUrl(reference) }] } : {}) }
      : {
          contents: [{ role: 'user', parts: [{ text: prompt }, ...(reference ? [{ inlineData: { mimeType: reference.mimeType, data: reference.bytes.toString('base64') } }] : [])] }],
          generationConfig: { responseModalities: ['IMAGE'] },
        }),
    redirect: 'error',
    signal: AbortSignal.timeout(50_000),
  }).catch(() => { throw new HttpError(504, '生成圖片逾時，請再試一次。') })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw imageRequestError(response, provider, result?.error)
  if (openai && result?.data?.[0]?.b64_json) return decodeImage(result.data[0].b64_json, 'image/webp', true)
  const part = result?.candidates?.[0]?.content?.parts?.find((item: { inlineData?: { data?: string }; thought?: boolean }) => item.inlineData?.data && !item.thought)
  if (part) return decodeImage(part.inlineData.data, part.inlineData.mimeType, true)
  throw new HttpError(422, '圖片服務沒有回傳圖片，請調整描述後重試。')
}

export function prepareImage(image: Raster, context: { owner: string | null; teamId: string | null; conversationId: string; messageId: string }) {
  const id = randomUUID()
  const attachment: ChatImage = { id, mimeType: image.mimeType }
  const statements: InStatement[] = [{
    sql: 'INSERT INTO chat_images (id, owner, team_id, conversation_id, message_id, mime_type, byte_length) VALUES (?, ?, ?, ?, ?, ?, ?)',
    args: [id, context.owner, context.teamId, context.conversationId, context.messageId, image.mimeType, image.bytes.length],
  }]
  const chunkSize = 192 * 1024
  for (let offset = 0; offset < image.bytes.length; offset += chunkSize) {
    statements.push({
      sql: 'INSERT INTO chat_image_chunks (image_id, position, data) VALUES (?, ?, ?)',
      args: [id, offset, Uint8Array.from(image.bytes.subarray(offset, offset + chunkSize))],
    })
  }
  return { attachment, statements }
}

export async function writeImage(transaction: Transaction, image: ReturnType<typeof prepareImage>) {
  // Avoid a single large libSQL request without a separate round trip for every chunk.
  for (let offset = 0; offset < image.statements.length; offset += 4) {
    await transaction.batch(image.statements.slice(offset, offset + 4))
  }
}

export function imageMetadata(row: Row, id: string, mime: string): ChatImage | undefined {
  const imageId = row[id]
  const mimeType = row[mime]
  if (typeof imageId === 'string' && typeof mimeType === 'string') return { id: imageId, mimeType }
}

async function imageBytes(db: Client, id: string, length: number) {
  const { rows } = await db.execute({
    sql: 'SELECT data FROM chat_image_chunks WHERE image_id = ? ORDER BY position',
    args: [id],
  })
  const bytes = Buffer.concat(rows.map(row => Buffer.from(row.data as ArrayBuffer)))
  if (bytes.length !== length) throw new HttpError(404, '找不到圖片。')
  return bytes
}

export async function handleImage(request: Request, getDatabase = cloudDatabase) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' })
  if (request.method !== 'GET') return new Response(null, { status: 405, headers })
  if (isForeignRequest(request)) return new Response(null, { status: 403, headers })
  try {
    const id = new URL(request.url).searchParams.get('id')
    if (!id || !/^[a-f0-9-]{36}$/.test(id)) return new Response(null, { status: 404, headers })
    const db = await getDatabase()
    const session = await readSession(db, request, headers, false)
    if (!session) return new Response(null, { status: 404, headers })
    const { rows: [image] } = await db.execute({
      sql: `SELECT mime_type, byte_length, team_id FROM chat_images i WHERE i.id = ? AND
        (i.owner = ? OR (? AND EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = i.team_id AND m.account_id = ?)))`,
      args: [id, session.owner, Boolean(session.account) ? 1 : 0, session.owner],
    })
    if (!image) return new Response(null, { status: 404, headers })
    if (typeof image.team_id === 'string') await authorizeTeamFlowTeam(db, session.owner, image.team_id)
    const bytes = await imageBytes(db, id, Number(image.byte_length))
    headers.set('Content-Type', String(image.mime_type))
    return new Response(Uint8Array.from(bytes), { headers })
  } catch (error) {
    return new Response(null, { status: error instanceof HttpError ? error.status : 503, headers })
  }
}
