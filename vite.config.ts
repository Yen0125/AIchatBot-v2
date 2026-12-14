import { mkdirSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { createClient } from '@libsql/client'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { handleAuth } from './server/auth'
import { handleOpenAIAuth } from './server/auth-openai'
import { handleChat } from './server/chat'
import { cloudDatabase, initializeDatabase } from './server/database'
import { handleKeys } from './server/account-api'
import { handleModels } from './server/models'
import { handleImage } from './server/images'
import { handleTeamFlowStatus } from './server/teamflow-status'
import { handleTeamFlowCallback, teamFlowCallbackPath } from './server/teamflow-link'
import { handleTeams } from './server/teams'
import { handleTeamEvents } from './server/team-events'
import { isForeignRequest, issueAccountSession } from './server/session'

const testAccounts = {
  a: { name: '本機測試 A', email: 'test-a@lumina.test' },
  b: { name: '本機測試 B', email: 'test-b@lumina.test' },
}

async function localSignIn(request: Request, database: () => ReturnType<typeof initializeDatabase>) {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (request.method !== 'POST') return new Response(null, { status: 405, headers })
  if (isForeignRequest(request)) return new Response(null, { status: 403, headers })
  const account = (await request.formData()).get('account')
  if (account !== 'a' && account !== 'b') return new Response(null, { status: 400, headers })
  const { name, email } = testAccounts[account]
  await issueAccountSession(await database(), request, headers, `local-test:${account}`, name, email)
  headers.set('Location', '/')
  return new Response(null, { status: 303, headers })
}

function localChat(): Plugin {
  const usesCloud = Boolean(process.env.TURSO_DATABASE_URL || process.env.TURSO_AUTH_TOKEN)
  const routes = new Map([
    ['/api/chat', handleChat],
    ['/api/auth/google', handleAuth],
    ['/api/auth/callback', handleAuth],
    ['/api/auth/logout', handleAuth],
    ['/api/auth/openai', handleOpenAIAuth],
    ['/api/auth/openai-callback', handleOpenAIAuth],
    ['/api/keys', handleKeys],
    ['/api/models', handleModels],
    ['/api/images', handleImage],
    ['/api/teamflow/status', handleTeamFlowStatus],
    [teamFlowCallbackPath, handleTeamFlowCallback],
    ['/api/teams', handleTeams],
    ['/api/team-events', handleTeamEvents],
  ])
  let local: ReturnType<typeof initializeDatabase> | undefined
  const database = () => {
    if (usesCloud) return cloudDatabase()
    mkdirSync('.local', { recursive: true })
    local ??= initializeDatabase(createClient({ url: 'file:.local/chat.db' })).catch((error: unknown) => {
      local = undefined
      throw error
    })
    return local
  }

  return {
    name: 'lumina-local-chat',
    configureServer(server) {
      server.middlewares.use(async (incoming, outgoing, next) => {
        const url = new URL(incoming.url ?? '/', `http://${incoming.headers.host ?? 'localhost'}`)
        const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(incoming.socket.remoteAddress ?? '')
        const testLogin = !usesCloud && !process.env.VERCEL && loopback && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        const isTestRoute = url.pathname === '/api/auth/local-test'
        const handle = routes.get(url.pathname)
        if (isTestRoute && !testLogin) {
          outgoing.writeHead(404).end()
          return
        }
        if (!handle && !isTestRoute) return next()

        try {
          const headers = new Headers()
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
          }
          const method = incoming.method ?? 'GET'
          const options: RequestInit & { duplex?: 'half' } = { method, headers }
          if (method !== 'GET' && method !== 'HEAD') {
            options.body = Readable.toWeb(incoming) as ReadableStream<Uint8Array>
            options.duplex = 'half'
          }
          const request = new Request(url, options)
          const response = isTestRoute ? await localSignIn(request, database)
            : await (handle === handleChat ? handleChat(request, database, testLogin) : handle!(request, database))
          const cookies = response.headers.getSetCookie()
          response.headers.delete('Set-Cookie')
          if (cookies.length) outgoing.setHeader('Set-Cookie', cookies)
          outgoing.writeHead(response.status, Object.fromEntries(response.headers))
          if (response.body) {
            await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>), outgoing)
          } else {
            outgoing.end()
          }
        } catch {
          if (outgoing.headersSent || outgoing.destroyed) return
          outgoing.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
          outgoing.end(JSON.stringify({ error: '無法處理這個請求。' }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const keys = ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN',
    'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
    'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI',
    'OPENAI_CLIENT_ID', 'OPENAI_CLIENT_SECRET', 'APP_URL', 'API_KEY_ENCRYPTION_KEY',
    'TEAMFLOW_BASE_URL', 'TEAMFLOW_MORU_SECRET', 'MORU_TEAMFLOW_SECRET']
  const env = loadEnv(mode, process.cwd(), keys)
  for (const key of keys) {
    if (!process.env[key] && env[key]) process.env[key] = env[key]
  }
  return { plugins: [vue(), localChat()] }
})
