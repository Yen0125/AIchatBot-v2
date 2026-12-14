import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Client, ResultSet } from '@libsql/client'
import { isProviderKey, type Provider } from '../shared/chat.js'
import { HttpError } from './provider.js'

function vaultKey() {
  const value = process.env.API_KEY_ENCRYPTION_KEY?.trim() ?? ''
  if (/^[a-f0-9]{64}$/i.test(value)) return Buffer.from(value, 'hex')
}

export function keyVaultEnabled() {
  return Boolean(vaultKey())
}

export function serverProviderKey(provider: Provider) {
  const value = provider === 'openai'
    ? process.env.OPENAI_API_KEY?.trim() ?? ''
    : (
        process.env.GEMINI_API_KEY?.trim()
        || process.env.GOOGLE_API_KEY?.trim()
        || process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
        || ''
      )
  return value && isProviderKey(provider, value) ? value : undefined
}

export function serverProviders(): Provider[] {
  return (['openai', 'gemini'] as const).filter(provider => Boolean(serverProviderKey(provider)))
}

export function providersQuery(owner: string) {
  return { sql: 'SELECT provider FROM account_keys WHERE owner = ?', args: [owner] }
}

export function parseProviders(result: ResultSet): Provider[] {
  return result.rows.flatMap(({ provider }) => provider === 'openai' || provider === 'gemini' ? [provider] : [])
}

export async function savedProviders(db: Client, owner: string): Promise<Provider[]> {
  if (!keyVaultEnabled()) return []
  return parseProviders(await db.execute(providersQuery(owner)))
}

export async function saveProviderKey(db: Client, owner: string, provider: Provider, value: string) {
  const key = vaultKey()
  if (!key) throw new HttpError(503, '網站尚未設定金鑰加密。')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(`lumina:v1:${owner}:${provider}`))
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  const sealed = [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.')
  await db.execute({
    sql: `INSERT INTO account_keys (owner, provider, sealed_key) VALUES (?, ?, ?)
      ON CONFLICT (owner, provider) DO UPDATE SET sealed_key = excluded.sealed_key`,
    args: [owner, provider, sealed],
  })
}

export async function resolveProviderKey(request: Request, db: Client, owner: string, provider: Provider, signedIn: boolean) {
  const authorization = request.headers.get('authorization')
  if (authorization !== null) {
    const entered = authorization.match(/^Bearer (\S+)$/)?.[1] ?? ''
    if (isProviderKey(provider, entered)) return entered
    throw new HttpError(400, '請確認 API Key 格式與所選模型相符。')
  }

  const key = signedIn && vaultKey()
  if (key) {
    const result = await db.execute({
      sql: 'SELECT sealed_key FROM account_keys WHERE owner = ? AND provider = ?', args: [owner, provider],
    })
    const sealed = result.rows[0]?.sealed_key
    if (typeof sealed === 'string') {
      try {
        const [iv, tag, ciphertext] = sealed.split('.').map(part => Buffer.from(part, 'base64url'))
        const cipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
        cipher.setAAD(Buffer.from(`lumina:v1:${owner}:${provider}`))
        cipher.setAuthTag(tag)
        return Buffer.concat([cipher.update(ciphertext), cipher.final()]).toString('utf8')
      } catch {
        throw new HttpError(409, '無法讀取帳號中的 API Key，請重新儲存金鑰。')
      }
    }
  }

  const shared = serverProviderKey(provider)
  if (shared) return shared

  throw new HttpError(400, 'AI 服務尚未設定預設金鑰，請管理員在伺服器環境變數設定 GEMINI_API_KEY 或 OPENAI_API_KEY。')
}
