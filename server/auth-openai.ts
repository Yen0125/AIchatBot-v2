import { createHash } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { cloudDatabase } from './database.js'
import { cookieNames, createToken, digest, isForeignRequest, issueAccountSession, readCookie, setCookie, siteRedirectUri, tokenPattern } from './session.js'

const startPath = '/api/auth/openai'
const callbackPath = '/api/auth/openai-callback'
const issuer = 'https://auth.openai.com'
const signInAge = 600

function openAIConfig(request: Request) {
  const clientId = process.env.OPENAI_CLIENT_ID?.trim()
  const clientSecret = process.env.OPENAI_CLIENT_SECRET?.trim()
  const redirectUri = siteRedirectUri(request, callbackPath)
  if (clientId && /^oaiapp_[A-Za-z0-9_-]+$/.test(clientId) && redirectUri) {
    return { clientId, clientSecret, redirectUri }
  }
}

export function chatGPTSignInEnabled(request: Request) {
  return Boolean(openAIConfig(request))
}

function trustedEndpoint(value: unknown) {
  if (typeof value !== 'string') throw new Error('Missing OpenAI OIDC endpoint')
  const url = new URL(value)
  if (url.origin !== issuer || url.username || url.password || url.hash) throw new Error('Invalid OpenAI OIDC endpoint')
  return url
}

async function discoverOpenAI() {
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
    redirect: 'error', signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('OpenAI OIDC discovery failed')
  const settings = await response.json()
  if (settings?.issuer !== issuer) throw new Error('Invalid OpenAI OIDC issuer')
  return {
    authorization: trustedEndpoint(settings.authorization_endpoint).href,
    token: trustedEndpoint(settings.token_endpoint).href,
    keys: createRemoteJWKSet(trustedEndpoint(settings.jwks_uri), { timeoutDuration: 8000 }),
  }
}

let discovery: ReturnType<typeof discoverOpenAI> | undefined
function openAIEndpoints() {
  discovery ??= discoverOpenAI().catch((error: unknown) => {
    discovery = undefined
    throw error
  })
  return discovery
}

function redirect(headers: Headers, location: string) {
  headers.set('Location', location)
  return new Response(null, { status: 303, headers })
}

export async function handleOpenAIAuth(request: Request, getDatabase = cloudDatabase): Promise<Response> {
  const url = new URL(request.url)
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  const cookie = cookieNames(request).openai
  const ticket = readCookie(request, cookie)

  try {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers })
    const config = openAIConfig(request)
    if (!config) return redirect(headers, '/?auth=chatgpt-unavailable')

    if (url.pathname === startPath) {
      if (isForeignRequest(request)) return new Response(null, { status: 403, headers })
      const endpoint = await openAIEndpoints()
      const freshTicket = createToken()
      const state = createToken()
      const nonce = createToken()
      const verifier = createToken()
      const now = Date.now()
      const db = await getDatabase()
      await db.batch([
        { sql: 'DELETE FROM openai_signins WHERE expires_at <= ? OR ticket_hash = ?', args: [now, digest(ticket)] },
        {
          sql: `INSERT INTO openai_signins (ticket_hash, state_hash, nonce, verifier, client_id, redirect_uri, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [digest(freshTicket), digest(state), nonce, verifier, config.clientId, config.redirectUri, now + signInAge * 1000],
        },
      ], 'write')
      setCookie(request, headers, cookie, freshTicket, signInAge)
      const authorization = new URL(endpoint.authorization)
      authorization.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: 'code',
        scope: 'openid profile email',
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }).toString()
      return redirect(headers, authorization.href)
    }

    if (url.pathname !== callbackPath) return new Response(null, { status: 404, headers })
    const state = url.searchParams.get('state') ?? ''
    if (!tokenPattern.test(ticket) || !tokenPattern.test(state)) return redirect(headers, '/?auth=chatgpt-failed')
    const db = await getDatabase()
    const consumed = await db.execute({
      sql: `DELETE FROM openai_signins WHERE ticket_hash = ? AND state_hash = ?
        AND client_id = ? AND redirect_uri = ? AND expires_at > ? RETURNING nonce, verifier`,
      args: [digest(ticket), digest(state), config.clientId, config.redirectUri, Date.now()],
    })
    const transaction = consumed.rows[0]
    if (!transaction) return redirect(headers, '/?auth=chatgpt-failed')
    setCookie(request, headers, cookie, '', 0)
    const oauthError = url.searchParams.get('error')
    if (oauthError) return redirect(headers, oauthError === 'access_denied' ? '/?auth=chatgpt-cancelled' : '/?auth=chatgpt-failed')
    const code = url.searchParams.get('code')
    if (!code || code.length > 2048) return redirect(headers, '/?auth=chatgpt-failed')

    const endpoint = await openAIEndpoints()
    const tokenHeaders = new Headers({ Accept: 'application/json' })
    if (config.clientSecret) {
      const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2)
      const credentials = Buffer.from(`${encode(config.clientId)}:${encode(config.clientSecret)}`).toString('base64')
      tokenHeaders.set('Authorization', `Basic ${credentials}`)
    }
    const response = await fetch(endpoint.token, {
      method: 'POST', headers: tokenHeaders, redirect: 'error', signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        client_id: config.clientId, redirect_uri: config.redirectUri, code,
        code_verifier: String(transaction.verifier), grant_type: 'authorization_code',
      }),
    })
    if (!response.ok) return redirect(headers, '/?auth=chatgpt-failed')
    const { id_token: idToken } = await response.json() as { id_token?: unknown }
    if (typeof idToken !== 'string') return redirect(headers, '/?auth=chatgpt-failed')

    const { payload } = await jwtVerify(idToken, endpoint.keys, {
      issuer, audience: config.clientId, algorithms: ['RS256'], clockTolerance: 5,
      requiredClaims: ['sub', 'exp', 'iat', 'nonce'], maxTokenAge: '10 minutes',
    })
    if (!payload.sub || payload.nonce !== transaction.nonce ||
      (payload.azp !== undefined && payload.azp !== config.clientId)) return redirect(headers, '/?auth=chatgpt-failed')

    const owner = `openai:${digest(JSON.stringify([issuer, config.clientId, payload.sub]))}`
    const email = payload.email_verified === true && typeof payload.email === 'string' ? payload.email.trim().slice(0, 254) || null : null
    const name = (typeof payload.name === 'string' && payload.name.trim().slice(0, 100)) || email || 'ChatGPT 使用者'
    await issueAccountSession(db, request, headers, owner, name, email)
    return redirect(headers, '/')
  } catch (error) {
    console.error('ChatGPT sign-in failed', error instanceof Error ? error.name : 'UnknownError')
    return redirect(headers, '/?auth=chatgpt-failed')
  }
}
