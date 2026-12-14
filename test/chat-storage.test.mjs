import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createClient } from '@libsql/client'
import { createServer } from 'vite'

test('upgrade, page, append and retry an existing conversation', async t => {
  const db = createClient({ url: 'file::memory:?cache=shared' })
  const anchor = createClient({ url: 'file::memory:?cache=shared' })
  await anchor.execute('SELECT 1')
  const vite = await createServer({
    configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false, hmr: false },
  })
  t.after(async () => { await vite.close(); db.close(); anchor.close() })
  const { initializeDatabase } = await vite.ssrLoadModule('/server/database.ts')
  const { issueAccountSession } = await vite.ssrLoadModule('/server/session.ts')
  const { handleChat } = await vite.ssrLoadModule('/server/chat.ts')
  const { handleImage } = await vite.ssrLoadModule('/server/images.ts')
  const owner = 'test-owner'
  const id = randomUUID()
  await db.execute(`CREATE TABLE conversations (owner TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
    model TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(owner,id))`)
  await db.execute({ sql: 'INSERT INTO conversations VALUES(?,?,?,?,?,?)', args: [owner, id, 'Earlier chat', 'gpt-4o', 'today', 500] })
  await initializeDatabase(db)
  await initializeDatabase({ execute: s => db.execute(s), batch: () => assert.fail('repeated DDL') })

  const oldestTurn = randomUUID()
  await db.execute({ sql: `WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x<999)
    INSERT INTO messages SELECT ?,?,x,CASE x WHEN 0 THEN ? ELSE printf('m-%d',x) END,
    CASE x%2 WHEN 0 THEN 'user' ELSE 'assistant' END, printf('message %d',x) FROM n`, args: [owner, id, oldestTurn] })
  async function signIn(who) {
    const cookies = new Headers()
    const scope = await issueAccountSession(db, new Request('http://localhost'), cookies, who, who, null)
    return { Cookie: cookies.get('set-cookie').split(';')[0], 'X-Lumina-Session': scope,
      'Content-Type': 'application/json', Authorization: 'Bearer sk-test-fixture' }
  }
  const auth = await signIn(owner)
  const other = await signIn('other')
  function chat(query, body, headers = auth) {
    return handleChat(new Request('http://localhost/api/chat?' + query, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
    }), async () => db)
  }
  const pageQuery = 'id=' + id + '&view=page'
  const turnQuery = 'id=' + id + '&view=turn'
  const session = await (await chat('view=session')).json()
  await db.execute({ sql: `WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<95)
    INSERT INTO conversations SELECT ?,printf('history-%03d',x),'test','gpt-4o','today',0 FROM n`, args: [owner] })
  const all = (await (await chat('')).json()).conversations
  let list = await (await chat('view=list')).json()
  assert.deepEqual(list.session, session.session)
  const seen = [...list.conversations]
  while (list.next) {
    assert.equal(list.conversations.length, 32)
    const query = new URLSearchParams({ view: 'list', afterTime: list.next.updatedAt, afterId: list.next.id })
    assert.equal((await chat(query, undefined, { ...other, 'X-Lumina-Session': auth['X-Lumina-Session'] })).status, 401)
    list = await (await chat(query)).json()
    assert.equal(list.session, undefined)
    seen.push(...list.conversations)
  }
  assert.equal(seen.length, 96)
  assert.deepEqual(seen, all)
  assert.equal((await chat('view=list&afterId=invalid')).status, 400)
  assert.deepEqual(Object.keys(session), ['session'])
  assert.deepEqual(session.session, (await (await chat('')).json()).session)
  assert.notEqual((await (await chat('view=session', undefined, other)).json()).session.scope, session.session.scope)
  assert.equal((await chat(pageQuery, undefined, { ...other, 'X-Lumina-Session': auth['X-Lumina-Session'] })).status, 401)
  assert.equal((await chat(pageQuery, undefined, other)).status, 404)
  assert.equal((await chat(pageQuery + '&before=-1')).status, 400)
  const full = await (await chat('id=' + id)).json()
  assert.equal(full.messages.length, 1000)
  let page = await (await chat(pageQuery)).json()
  assert.equal(page.before, 960)
  const history = [...page.messages]
  while (page.before !== null) {
    page = await (await chat(pageQuery + '&before=' + page.before)).json()
    assert.equal(page.messages.length, 40)
    history.unshift(...page.messages)
  }
  assert.deepEqual(history, full.messages)

  let providerCalls = 0
  let beforeAnswer = async () => {}
  const photo = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA'
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    providerCalls++
    const input = JSON.parse(options.body).input
    assert.equal(input.length, 25)
    await beforeAnswer(input)
    return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'reply' }] }] })
  })
  const turn = { content: 'hello', model: 'gpt-4o', isNew: false, turnId: randomUUID(), image: photo }
  beforeAnswer = async input => {
    assert.equal(input[0].content, 'message 976')
    assert.equal(input.at(-1).content[1].image_url, photo)
  }
  const saved = await (await chat(turnQuery, turn)).json()
  assert.equal(saved.revision, 501)
  assert.deepEqual(saved.messages.map(m => m.id), [turn.turnId, turn.turnId + '-reply'])
  const latest = await (await chat(pageQuery)).json()
  assert.deepEqual(latest.messages.slice(-2), saved.messages)
  const image = await handleImage(new Request('http://localhost/api/images?id=' + saved.messages[0].image.id, { headers: auth }), async () => db)
  assert.equal(image.status, 200)
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), photo.split(',')[1])
  for (const turnId of [oldestTurn, turn.turnId]) {
    const retry = await (await chat(turnQuery, { ...turn, turnId })).json()
    assert.equal(retry.reload, true)
  }
  assert.equal(providerCalls, 1)

  // Commit another tab's turn between the first tab's context read and write.
  beforeAnswer = async () => {
    beforeAnswer = async () => {}
    const winner = await chat(turnQuery, { ...turn, image: undefined, turnId: randomUUID() })
    assert.equal(winner.status, 200)
  }
  const conflict = await chat(turnQuery, { ...turn, image: undefined, turnId: randomUUID() })
  assert.equal(conflict.status, 409)
  assert.equal((await (await chat(pageQuery)).json()).revision, 502)
  const legacy = await (await chat('id=' + id, { ...turn, image: undefined, turnId: randomUUID() })).json()
  assert.equal(legacy.messages.length, 1006)

  const newId = randomUUID()
  const newTurn = { ...turn, isNew: true, image: undefined, turnId: randomUUID() }
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'new reply' }] }],
  }))
  const first = await (await chat('id=' + newId + '&view=turn', newTurn)).json()
  assert.equal(first.revision, 1)
  assert.deepEqual(first.messages.map(m => m.id), [newTurn.turnId, newTurn.turnId + '-reply'])
  const firstPage = await (await chat('id=' + newId + '&view=page')).json()
  assert.equal(firstPage.before, null)
  assert.deepEqual(firstPage.messages, first.messages)

  // Verify shared server-side AI keys allow chatting without an Authorization header.
  const previousOpenAIKey = process.env.OPENAI_API_KEY
  const previousGeminiKey = process.env.GEMINI_API_KEY
  process.env.OPENAI_API_KEY = 'sk-server-shared-key'
  process.env.GEMINI_API_KEY = 'AIzaSyServerSharedKey123456'
  t.after(() => {
    if (previousOpenAIKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previousOpenAIKey
    if (previousGeminiKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = previousGeminiKey
  })
  const noKeyHeaders = { Cookie: auth.Cookie, 'X-Lumina-Session': auth['X-Lumina-Session'], 'Content-Type': 'application/json' }
  const sharedSession = await (await chat('view=session', undefined, noKeyHeaders)).json()
  assert.deepEqual(sharedSession.session.serverKeys, ['openai', 'gemini'])
  const sharedChatId = randomUUID()
  const sharedTurn = await (await chat('id=' + sharedChatId + '&view=turn', {
    content: 'hi without personal key', model: 'gpt-4o', isNew: true, turnId: randomUUID(),
  }, noKeyHeaders)).json()
  assert.equal(sharedTurn.messages.length, 2)
  assert.equal(sharedTurn.messages[1].content, 'new reply')
})

test('Google OAuth config aliases, redirect fallback, and embedded token logout', async t => {
  const db = createClient({ url: 'file::memory:' })
  const vite = await createServer({
    configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false, hmr: false },
  })
  t.after(async () => { await vite.close(); db.close() })
  const { initializeDatabase } = await vite.ssrLoadModule('/server/database.ts')
  await initializeDatabase(db)
  const { googleSignInEnabled, handleAuth } = await vite.ssrLoadModule('/server/auth.ts')
  const { issueAccountSessionWithToken } = await vite.ssrLoadModule('/server/session.ts')

  const envKeys = ['APP_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'VERCEL_PROJECT_PRODUCTION_URL']
  const saved = Object.fromEntries(envKeys.map(key => [key, process.env[key]]))
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  for (const key of envKeys) delete process.env[key]
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id-fixture'
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret-fixture'

  assert.equal(googleSignInEnabled(new Request('http://localhost:5175/api/chat')), true)
  const authStart = await handleAuth(new Request('http://localhost:5175/api/auth/google'), async () => db)
  assert.equal(authStart.status, 303)
  const googleAuthUrl = new URL(authStart.headers.get('location'))
  assert.equal(googleAuthUrl.searchParams.get('client_id'), 'client-id-fixture')
  assert.equal(googleAuthUrl.searchParams.get('redirect_uri'), 'http://localhost:5175/api/auth/callback')

  process.env.VERCEL_PROJECT_PRODUCTION_URL = 'https://moru-demo.vercel.app/'
  assert.equal(googleSignInEnabled(new Request('https://moru-demo.vercel.app/api/chat')), true)

  const headers = new Headers()
  const { scope, token } = await issueAccountSessionWithToken(db, new Request('https://moru-demo.vercel.app'), headers, 'google:abc', 'Tester', 'tester@example.com', true)
  const logout = await handleAuth(new Request('https://moru-demo.vercel.app/api/auth/logout', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'X-Lumina-Embed': '1',
      'X-Lumina-Embed-Token': token,
      'X-Lumina-Session': scope,
    },
  }), async () => db)
  assert.equal(logout.status, 204)
})
