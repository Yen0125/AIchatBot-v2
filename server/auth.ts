import { createHash } from 'node:crypto'
import type { Client } from '@libsql/client'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { cloudDatabase } from './database.js'
import {
  cookieNames, createToken, digest, isForeignRequest, isTopLevelNavigation, issueAccountSession,
  issueAccountSessionWithToken, readAccountCookie, readCookie, resolveGoogleRedirectUri, sessionScope,
  setCookie, tokenPattern,
} from './session.js'

const callbackPath = '/api/auth/callback'
const loginAge = 600
const issuers = ['https://accounts.google.com', 'accounts.google.com']
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 8000 })

function googleConfig(request: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()
  const redirectUri = resolveGoogleRedirectUri(request, callbackPath)
  if (clientId && clientSecret && redirectUri) return { clientId, clientSecret, redirectUri }
}

export function googleSignInEnabled(request: Request) {
  return Boolean(googleConfig(request))
}

function redirect(headers: Headers, location: string) {
  headers.set('Location', location)
  return new Response(null, { status: 303, headers })
}

function finishPopup(headers: Headers, success: boolean) {
  const nonce = createToken()
  headers.set('Content-Type', 'text/html; charset=utf-8')
  headers.set('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors 'none'`)
  const message = success ? '已完成 Google 授權，請回到原本的內嵌頁。' : 'Google 授權未完成，請回到原本的內嵌頁重試。'
  return new Response(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MORU Google 授權</title><p>${message}你可以關閉這個視窗。</p><script nonce="${nonce}">window.close()</script></html>`, { headers })
}

async function storeEmbedSignIn(db: Client, challenge: string, owner: string | null, name: string | null, email: string | null) {
  const now = Date.now()
  await db.batch([
    { sql: 'DELETE FROM google_embed_signins WHERE expires_at <= ?', args: [now] },
    {
      sql: 'INSERT INTO google_embed_signins (challenge, owner, name, email, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (challenge) DO NOTHING',
      args: [challenge, owner, name, email, now + 120_000],
    },
  ], 'write')
}

async function claimEmbedSignIn(request: Request, headers: Headers, getDatabase: typeof cloudDatabase) {
  if (isForeignRequest(request)) return new Response(null, { status: 403, headers })
  const secret = request.headers.get('x-lumina-handoff') ?? ''
  if (!tokenPattern.test(secret)) return new Response(null, { status: 400, headers })
  const db = await getDatabase()
  const args = [digest(secret), Date.now()]
  const available = await db.execute({ sql: 'SELECT 1 FROM google_embed_signins WHERE challenge = ? AND expires_at > ?', args })
  if (!available.rows.length) return Response.json({ status: 'pending' }, { headers })
  const result = await db.execute({
    sql: 'DELETE FROM google_embed_signins WHERE challenge = ? AND expires_at > ? RETURNING owner, name, email', args,
  })
  const account = result.rows[0]
  if (!account) return Response.json({ status: 'pending' }, { headers })
  if (typeof account.owner !== 'string' || typeof account.name !== 'string') return Response.json({ status: 'failed' }, { headers })
  const { scope, token } = await issueAccountSessionWithToken(db, request, headers, account.owner, account.name,
    typeof account.email === 'string' ? account.email : null, true)
  return Response.json({ status: 'signed-in', scope, embedToken: token }, { headers })
}

export async function handleAuth(request: Request, getDatabase = cloudDatabase): Promise<Response> {
  const url = new URL(request.url)
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  const names = cookieNames(request)
  let verifiedEmbed = ''
  async function failedSignIn(location = '/?auth=failed') {
    if (!verifiedEmbed) return redirect(headers, location)
    await getDatabase().then(db => storeEmbedSignIn(db, verifiedEmbed, null, null, null)).catch(() => undefined)
    return finishPopup(headers, false)
  }

  try {
    if (url.pathname === '/api/auth/logout') {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers })
      if (isForeignRequest(request)) return new Response(null, { status: 403, headers })
      const { token: accountToken, name: accountCookie, partitioned, fromHeader } = readAccountCookie(request)
      const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false
      if (tokenPattern.test(accountToken)) {
        const headerScope = request.headers.get('x-lumina-session')
        const scope = headerScope ?? (await request.formData().catch(() => null))?.get('scope')
        if (scope !== sessionScope(accountToken)) {
          return wantsJson ? Response.json({ error: '登入狀態已變更。' }, { status: 409, headers }) : redirect(headers, '/?auth=changed')
        }
        const db = await getDatabase()
        await db.execute({ sql: 'DELETE FROM auth_sessions WHERE token_hash = ?', args: [digest(accountToken)] })
      }
      if (!fromHeader) setCookie(request, headers, accountCookie, '', 0, partitioned ? 'None' : 'Lax', partitioned)
      if (fromHeader || accountCookie !== names.account) setCookie(request, headers, names.account, '', 0)
      setCookie(request, headers, names.login, '', 0)
      if (readCookie(request, names.openai)) setCookie(request, headers, names.openai, '', 0)
      return wantsJson ? new Response(null, { status: 204, headers }) : redirect(headers, '/')
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/google') return await claimEmbedSignIn(request, headers, getDatabase)
    if (request.method !== 'GET') return new Response(null, { status: 405, headers })
    const config = googleConfig(request)
    if (!config) return redirect(headers, '/?auth=unavailable')

    if (url.pathname === '/api/auth/google') {
      if (isForeignRequest(request) && !isTopLevelNavigation(request)) return new Response(null, { status: 403, headers })
      const state = createToken()
      const nonce = createToken()
      const verifier = createToken()
      const embed = url.searchParams.get('embed') ?? ''
      if (embed && !tokenPattern.test(embed)) return new Response(null, { status: 400, headers })
      const codeChallenge = createHash('sha256').update(verifier).digest('base64url')
      setCookie(request, headers, names.login, `${state}.${nonce}.${verifier}${embed ? `.${embed}` : ''}`, loginAge)
      const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      authorize.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString()
      return redirect(headers, authorize.href)
    }

    if (url.pathname !== callbackPath) return new Response(null, { status: 404, headers })
    const [state = '', nonce = '', verifier = '', embed = ''] = readCookie(request, names.login).split('.')
    if (![state, nonce, verifier].every(value => tokenPattern.test(value)) || url.searchParams.get('state') !== state) {
      return redirect(headers, '/?auth=failed')
    }
    verifiedEmbed = tokenPattern.test(embed) ? embed : ''
    setCookie(request, headers, names.login, '', 0)
    if (url.searchParams.get('error') === 'access_denied') return failedSignIn('/?auth=cancelled')
    const code = url.searchParams.get('code')
    if (!code || code.length > 2048) return failedSignIn()

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return failedSignIn()
    const { id_token: idToken } = await response.json() as { id_token?: unknown }
    if (typeof idToken !== 'string') return failedSignIn()

    const { payload } = await jwtVerify(idToken, googleKeys, {
      issuer: issuers, audience: config.clientId, algorithms: ['RS256'], clockTolerance: 30,
      requiredClaims: ['sub', 'exp', 'iat', 'nonce'], maxTokenAge: '10 minutes',
    })
    if (payload.nonce !== nonce || (payload.azp !== undefined && payload.azp !== config.clientId) ||
      !payload.sub || !/^[!-~]{1,255}$/.test(payload.sub)) return failedSignIn()

    const owner = `google:${digest(payload.sub)}`
    const email = payload.email_verified === true && typeof payload.email === 'string' ? payload.email.slice(0, 254) : null
    const name = (typeof payload.name === 'string' && payload.name.trim().slice(0, 100)) || email || 'Google 使用者'
    const db = await getDatabase()
    if (verifiedEmbed) {
      await storeEmbedSignIn(db, verifiedEmbed, owner, name, email)
      await issueAccountSession(db, request, headers, owner, name, email, false)
      return finishPopup(headers, true)
    }
    await issueAccountSession(db, request, headers, owner, name, email)
    return redirect(headers, '/')
  } catch (error) {
    console.error('Account request failed', error instanceof Error ? error.name : 'UnknownError')
    if (request.method === 'POST' && url.pathname === '/api/auth/google') return new Response(null, { status: 503, headers })
    if (url.pathname === '/api/auth/logout' && request.headers.get('accept')?.includes('application/json')) {
      return Response.json({ error: '目前無法登出，請稍後再試。' }, { status: 503, headers })
    }
    return failedSignIn(url.pathname === '/api/auth/logout' ? '/?auth=logout-failed' : '/?auth=failed')
  }
}
