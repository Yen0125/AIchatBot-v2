import { createHash, randomBytes } from 'node:crypto'
import type { Client } from '@libsql/client'
import type { Account } from '../shared/chat.js'

export const tokenPattern = /^[a-f0-9]{64}$/
const accountSessionAge = 30 * 24 * 60 * 60
const guestSessionAge = 365 * 24 * 60 * 60

export function createToken() {
  return randomBytes(32).toString('hex')
}

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function sessionScope(token: string) {
  return digest(`lumina-scope:${token}`)
}

export function isSecure(request: Request) {
  return new URL(request.url).protocol === 'https:' || process.env.VERCEL === '1'
}

export function cookieNames(request: Request) {
  return isSecure(request)
    ? { guest: '__Host-lumina', account: '__Host-lumina-account', login: '__Host-lumina-login', openai: '__Host-lumina-openai' }
    : { guest: 'lumina-dev', account: 'lumina-account-dev', login: 'lumina-login-dev', openai: 'lumina-openai-dev' }
}

export function siteRedirectUri(request: Request, path: string) {
  const base = process.env.APP_URL?.trim()
  if (!base) return undefined
  try {
    const url = new URL(base)
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !local) || url.origin !== new URL(request.url).origin ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password) return undefined
    return new URL(path, url).href
  } catch {
    return undefined
  }
}

export function readCookie(request: Request, name: string) {
  return request.headers.get('cookie')?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(`${name}=`))?.slice(name.length + 1) ?? ''
}

export function setCookie(request: Request, headers: Headers, name: string, value: string, age: number, sameSite = 'Lax', partitioned = false) {
  headers.append('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${age}${isSecure(request) || partitioned ? '; Secure' : ''}${partitioned ? '; Partitioned' : ''}`)
}

const embedAccountCookie = '__Host-lumina-embed-account'

export function readAccountCookie(request: Request) {
  const embedded = readCookie(request, embedAccountCookie)
  if (tokenPattern.test(embedded)) return { token: embedded, name: embedAccountCookie, partitioned: true }
  const name = cookieNames(request).account
  return { token: readCookie(request, name), name, partitioned: false }
}

export function isForeignRequest(request: Request) {
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  return (origin !== null && origin !== new URL(request.url).origin) || site === 'cross-site' || site === 'same-site'
}

export async function issueAccountSession(db: Client, request: Request, headers: Headers, owner: string, name: string, email: string | null, partitioned = false) {
  const cookie = partitioned ? embedAccountCookie : cookieNames(request).account
  const previous = readCookie(request, cookie)
  const token = createToken()
  const now = Date.now()
  await db.batch([
    { sql: 'DELETE FROM auth_sessions WHERE expires_at <= ? OR token_hash = ?', args: [now, digest(previous)] },
    {
      sql: 'INSERT INTO auth_sessions (token_hash, owner, name, email, expires_at) VALUES (?, ?, ?, ?, ?)',
      args: [digest(token), owner, name, email, now + accountSessionAge * 1000],
    },
  ], 'write')
  setCookie(request, headers, cookie, token, accountSessionAge, partitioned ? 'None' : 'Lax', partitioned)
  return sessionScope(token)
}

export async function readSession(db: Client, request: Request, headers: Headers, createGuest: boolean) {
  const names = cookieNames(request)
  const { token: accountToken, name: accountCookie, partitioned } = readAccountCookie(request)
  if (tokenPattern.test(accountToken)) {
    const result = await db.execute({
      sql: 'SELECT owner, name, email FROM auth_sessions WHERE token_hash = ? AND expires_at > ?',
      args: [digest(accountToken), Date.now()],
    })
    const row = result.rows[0]
    if (row) {
      const owner = String(row.owner)
      const account: Account = {
        provider: owner.startsWith('openai:') ? 'chatgpt' : 'google',
        name: String(row.name),
        email: typeof row.email === 'string' ? row.email : null,
      }
      return { owner, scope: sessionScope(accountToken), account }
    }
  }
  if (accountToken) {
    if (!createGuest) return undefined
    setCookie(request, headers, accountCookie, '', 0, partitioned ? 'None' : 'Lax', partitioned)
  }

  let guest = readCookie(request, names.guest)
  if (!tokenPattern.test(guest)) {
    if (!createGuest) return undefined
    guest = createToken()
    setCookie(request, headers, names.guest, guest, guestSessionAge, 'Strict')
  }
  return { owner: digest(guest), scope: sessionScope(guest), account: null }
}
