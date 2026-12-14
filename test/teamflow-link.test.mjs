import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createClient } from '@libsql/client'
import { createServer } from 'vite'

test('TeamFlow accounts share one project discussion and lose access when membership is removed', async t => {
  const moru = 'https://moru.example.test'
  const teamflow = 'https://teamflow.example.test'
  const secret = 'a'.repeat(64)
  const project = { id: 'project-1', name: 'Shared project', status: 'active', isLeader: false }
  const members = new Set(['member-a', 'member-b'])
  const codes = new Map()
  const environment = { APP_URL: moru, TEAMFLOW_BASE_URL: teamflow, MORU_TEAMFLOW_SECRET: secret, TEAMFLOW_MORU_SECRET: 'b'.repeat(64) }
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]))
  Object.assign(process.env, environment)
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const client = createClient({ url: 'file::memory:' })
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, hmr: false } })
  t.after(async () => { await vite.close(); client.close() })
  const { initializeDatabase } = await vite.ssrLoadModule('/server/database.ts')
  const db = await initializeDatabase(client)
  const getDatabase = async () => db
  const { issueAccountSession } = await vite.ssrLoadModule('/server/session.ts')
  const { handleTeamFlowCallback } = await vite.ssrLoadModule('/server/teamflow-link.ts')
  const { handleTeams } = await vite.ssrLoadModule('/server/teams.ts')
  const { handleTeamEvents } = await vite.ssrLoadModule('/server/team-events.ts')
  const { handleImage } = await vite.ssrLoadModule('/server/images.ts')
  let exchanges = 0
  const gradeSubmissions = []
  const revocations = []
  let revokeAvailable = false
  t.mock.method(globalThis, 'fetch', async (target, request) => {
    const url = new URL(target)
    assert.equal(url.origin, teamflow)
    assert.equal(request.headers.Authorization, 'Bearer ' + secret)
    assert.equal(request.redirect, 'error')
    const body = JSON.parse(request.body)
    if (url.pathname === '/api/moru/link/exchange') {
      exchanges++
      const verification = codes.get(body.code)
      assert.ok(verification, 'The authorization code is valid and unused.')
      assert.equal(body.redirectUri, moru + '/api/teamflow/callback')
      assert.equal(createHash('sha256').update(body.codeVerifier).digest('base64url'), verification.challenge)
      assert.equal(typeof body.moruEmail, 'string')
      codes.delete(body.code)
      if (body.moruEmail !== verification.memberId + '@example.test') {
        return Response.json({ code: 'email_mismatch' }, { status: 403 })
      }
      return Response.json({ memberId: verification.memberId })
    }
    if (url.pathname === '/api/moru/projects') {
      assert.deepEqual(Object.keys(body), ['memberId'])
      return Response.json({ projects: members.has(body.memberId) ? [{ ...project, email: 'excluded@example.test' }] : [] })
    }
    if (url.pathname === '/api/moru/link/revoke') {
      revocations.push(body)
      assert.equal(body.memberId, 'member-b')
      return revokeAvailable ? Response.json({ unlinked: true }) : new Response(null, { status: 503 })
    }
    if (url.pathname === '/api/moru/conversation-grades') {
      assert.deepEqual(Object.keys(body), ['submissionId', 'projectId', 'memberId', 'transcript'])
      assert.equal(body.projectId, project.id)
      assert.equal(body.memberId, 'member-a')
      assert.equal(body.transcript.fileName, 'moru-conversation.json')
      assert.match(body.submissionId, /^[a-f0-9-]{36}$/)
      gradeSubmissions.push(body)
      return Response.json({ submissionId: body.submissionId, memberId: body.memberId, projectId: project.id,
        taskId: null, status: 'scored', score: 80, maxScore: 100 })
    }
    assert.equal(url.pathname, '/api/moru/project-context')
    assert.deepEqual(Object.keys(body), ['projectId', 'memberId', 'taskId'])
    if (!members.has(body.memberId) || body.projectId !== project.id) {
      return Response.json({ code: 'project_access_denied' }, { status: 403 })
    }
    assert.equal(body.taskId, null)
    return Response.json({ memberId: body.memberId, project, task: null })
  })

  async function signIn(owner, email = owner.replace(/^account-/, 'member-') + '@example.test') {
    const headers = new Headers()
    const scope = await issueAccountSession(db, new Request(moru), headers, owner, owner, email)
    return { Cookie: headers.get('set-cookie').split(';')[0], 'X-Lumina-Session': scope }
  }
  function call(headers, query, body) {
    return handleTeams(new Request(moru + '/api/teams?' + query, {
      headers: { ...headers, 'Content-Type': 'application/json' },
      method: body === undefined ? 'GET' : 'POST',
      body: JSON.stringify(body),
    }), getDatabase)
  }
  async function authorize(headers, memberId) {
    const response = await call(headers, 'action=teamflow-link', {})
    assert.equal(response.status, 200)
    const consent = new URL((await response.json()).redirectUrl)
    assert.equal(consent.origin + consent.pathname, teamflow + '/moru/connect')
    assert.equal(consent.searchParams.get('redirect_uri'), moru + '/api/teamflow/callback')
    const code = randomBytes(32).toString('base64url')
    codes.set(code, { memberId, challenge: consent.searchParams.get('code_challenge') })
    return moru + '/api/teamflow/callback?' + new URLSearchParams({ code, state: consent.searchParams.get('state') })
  }
  async function callback(url, headers) {
    return (await handleTeamFlowCallback(new Request(url, { headers }), getDatabase)).headers.get('Location')
  }

  const a = await signIn('account-a')
  const b = await signIn('account-b')
  const outsider = await signIn('outsider', 'member-b@example.test')
  const differentEmail = await signIn('different-email')
  assert.equal((await call(await signIn('no-email', null), 'action=teamflow-link', {})).status, 403)
  assert.deepEqual(await (await call(a, 'action=teamflow-projects')).json(), { linked: false, projects: [] })
  const url = await authorize(a, 'member-a')
  assert.equal(await callback(url, b), '/?teamflow=failed')
  assert.equal(await callback(url, await signIn('account-a')), '/?teamflow=failed')
  assert.equal(exchanges, 0)
  assert.equal(await callback(url, a), '/?teamflow=linked')
  assert.equal(await callback(url, a), '/?teamflow=failed')
  assert.equal(exchanges, 1)
  assert.equal(await callback(await authorize(b, 'member-b'), b), '/?teamflow=linked')
  assert.equal(await callback(await authorize(outsider, 'member-b'), outsider), '/?teamflow=conflict')
  const mismatch = new URL(await authorize(differentEmail, 'member-a'))
  mismatch.searchParams.set('moruEmail', 'member-a@example.test')
  assert.equal(await callback(mismatch, differentEmail), '/?teamflow=email-mismatch')
  assert.deepEqual(await (await call(differentEmail, 'action=teamflow-projects')).json(), { linked: false, projects: [] })
  assert.deepEqual(await (await call(a, 'action=teamflow-projects')).json(), { linked: true, projects: [project] })
  const open = headers => call(headers, 'action=teamflow-open', { projectId: project.id, memberId: 'ignored' })
  assert.equal((await open(outsider)).status, 403)

  const [openedByA, openedByB] = await Promise.all([open(a), open(b)])
  assert.equal(openedByA.status, 200)
  assert.equal(openedByB.status, 200)
  const { teamId } = await openedByA.json()
  assert.deepEqual(await openedByB.json(), { teamId })
  const snapshot = await (await call(a, 'team=' + teamId + '&channel=members')).json()
  assert.equal(snapshot.conversations.length, 1)
  assert.equal(snapshot.team.name, project.name)
  assert.equal((await call(a, 'team=' + teamId + '&action=invite', {})).status, 403)
  assert.deepEqual(await (await call(a, 'workspace=1')).json(), { teams: [], snapshot: null })
  const send = (headers, content = 'Shared message') => call(headers, 'team=' + teamId + '&action=member-message', {
    conversationId: snapshot.conversationId, turnId: randomUUID(), content,
  })
  assert.equal((await send(a)).status, 201)
  const read = headers => call(headers, 'team=' + teamId + '&channel=members')
  assert.equal((await (await read(b)).json()).memberMessages[0].content, 'Shared message')
  assert.equal((await read(outsider)).status, 403)
  const submitGrade = (headers, channel, conversationId = snapshot.conversationId) =>
    call(headers, 'team=' + teamId + '&action=teamflow-grade', { channel, conversationId, memberId: 'ignored' })
  assert.equal((await submitGrade(b, 'members')).status, 422)
  assert.equal((await submitGrade(a, 'members', randomUUID())).status, 404)
  assert.equal((await send(b, 'Teammate private contribution')).status, 201)
  for (let attempt = 0; attempt < 2; attempt++) {
    const submitted = await submitGrade(a, 'members')
    assert.equal(submitted.status, 200)
    assert.deepEqual(await submitted.json(), { status: 'scored', score: 80, maxScore: 100 })
  }
  assert.equal(gradeSubmissions[0].submissionId, gradeSubmissions[1].submissionId)
  assert.deepEqual(JSON.parse(gradeSubmissions[0].transcript.text), { messages: [{ role: 'user', content: 'Shared message' }] })
  assert.equal((await send(a, 'A new contribution')).status, 201)
  assert.equal((await submitGrade(a, 'members')).status, 200)
  assert.notEqual(gradeSubmissions.at(-1).submissionId, gradeSubmissions[0].submissionId)

  const otherViewer = await (await read(b)).json()
  for (const [speaker, question, answer] of [
    [snapshot.viewerId, 'My verified test', 'Answer to my test'],
    [otherViewer.viewerId, 'Teammate AI question', 'Teammate AI answer'],
  ]) {
    const inserted = await db.execute({
      sql: `INSERT INTO team_turns (conversation_id, id, author, question, model, answer, status, created_at)
        VALUES (?, ?, '', ?, 'test-model', ?, 'done', 0) RETURNING seq`,
      args: [snapshot.conversationId, randomUUID(), question, answer],
    })
    await db.execute({
      sql: "INSERT INTO team_turn_annotations (turn_seq, member_id, mentions) VALUES (?, ?, '[]')",
      args: [inserted.rows[0].seq, speaker],
    })
  }
  assert.equal((await submitGrade(a, 'ai')).status, 200)
  assert.deepEqual(JSON.parse(gradeSubmissions.at(-1).transcript.text), { messages: [
    { role: 'user', content: 'My verified test' },
    { role: 'assistant', content: 'Answer to my test' },
  ] })

  const eventRequest = () => new Request(moru + '/api/team-events?team=' + teamId, { headers: a })
  const revision = (await (await handleTeamEvents(eventRequest(), getDatabase)).json()).revision
  assert.equal(typeof revision, 'number')
  const unchanged = new Request(eventRequest().url + '&since=' + revision, { headers: a })
  const idle = await handleTeamEvents(unchanged, getDatabase)
  assert.equal(idle.status, 204)
  assert.equal(idle.body, null)
  const legacy = await handleTeamEvents(new Request(eventRequest().url, { headers: { ...a, Accept: 'text/event-stream' } }), getDatabase)
  assert.match(await legacy.text(), /retry: 5000\n\nid: \d+\nevent: team/)
  assert.equal((await handleTeamEvents(new Request(unchanged.url, { headers: { ...a, 'X-Lumina-Session': 'stale' } }), getDatabase)).status, 401)
  members.delete('member-a')
  assert.equal((await handleTeamEvents(unchanged, getDatabase)).status, 403)
  assert.deepEqual(await (await call(a, 'action=teamflow-projects')).json(), { linked: true, projects: [] })
  for (const response of [await open(a), await read(a), await send(a), await handleTeamEvents(eventRequest(), getDatabase)]) {
    assert.equal(response.status, 403)
    assert.equal((await response.json()).code, 'TEAMFLOW_ACCESS_DENIED')
  }
  const aiSend = await call(a, 'team=' + teamId + '&action=send', {
    conversationId: snapshot.conversationId, turnId: randomUUID(), content: 'Revoked account',
  })
  assert.equal(aiSend.status, 403)
  assert.equal((await submitGrade(a, 'ai')).status, 403)
  assert.equal(gradeSubmissions.length, 4)

  const imageId = randomUUID()
  await db.execute({
    sql: 'INSERT INTO chat_images (id, team_id, conversation_id, message_id, mime_type, byte_length) VALUES (?, ?, ?, ?, ?, ?)',
    args: [imageId, teamId, snapshot.conversationId, randomUUID(), 'image/png', 1],
  })
  assert.equal((await handleImage(new Request(moru + '/api/images?id=' + imageId, { headers: a }), getDatabase)).status, 403)
  assert.equal((await read(b)).status, 200)

  const status = async headers => (await (await call(headers, 'action=teamflow-link-status')).json()).status
  const unlink = headers => call(headers, 'action=teamflow-unlink', {})
  assert.equal(await status(b), 'linked')
  assert.equal((await unlink({ ...b, 'X-Lumina-Session': 'invalid' })).status, 401)
  assert.equal(revocations.length, 0)
  const ordinary = await call(b, 'action=create', { name: 'Ordinary team' })
  assert.equal(ordinary.status, 201)
  const outstanding = await authorize(b, 'member-b')
  assert.deepEqual(await (await unlink(b)).json(), { status: 'revocation_pending' })
  assert.equal(await status(b), 'revocation_pending')
  assert.equal(await callback(outstanding, b), '/?teamflow=failed')
  assert.equal((await call(b, 'action=teamflow-link', {})).status, 409)
  assert.equal((await open(b)).status, 403)
  assert.equal((await handleImage(new Request(moru + '/api/images?id=' + imageId, { headers: b }), getDatabase)).status, 404)
  assert.equal((await (await call(b, 'workspace=1')).json()).snapshot.team.name, 'Ordinary team')
  const second = await (await call(b, 'action=create', { name: 'Second team' })).json()
  const preferred = await (await call(b, 'workspace=1&preferred=' + second.teamId)).json()
  assert.equal(preferred.snapshot.team.id, second.teamId)
  assert.equal(preferred.teams.length, 2)
  assert.equal((await (await call(b, 'workspace=1&preferred=' + teamId)).json()).snapshot.team.name, 'Ordinary team')
  assert.equal((await (await call(a, 'workspace=1&preferred=' + second.teamId)).json()).snapshot, null)
  const { rows: [remaining] } = await db.execute('SELECT COUNT(*) AS count FROM team_member_messages')
  assert.equal(remaining.count, 3)

  revokeAvailable = true
  assert.deepEqual(await (await unlink(b)).json(), { status: 'unlinked' })
  assert.equal(await status(b), 'unlinked')
  assert.deepEqual(revocations[0], revocations[1])
  const relink = await authorize(b, 'member-b')
  assert.equal(await callback(relink, b), '/?teamflow=linked')
  assert.deepEqual(await (await open(b)).json(), { teamId })
  assert.equal((await (await read(b)).json()).memberMessages.length, 3)

  const localQuery = 'team=' + second.teamId
  const { conversationId: localChat } = await (await call(b, localQuery + '&action=conversation', { title: 'History' })).json()
  await db.batch([
    { sql: 'INSERT INTO team_members VALUES (?,?,?,?)', args: [second.teamId, 'old-account', 'old-id', 'Former speaker'] },
    { sql: `INSERT INTO team_turns(conversation_id,id,author,question,model,status,created_at)
      VALUES(?,?,?,'old question','gpt-4o','done',0)`, args: [localChat, randomUUID(), 'Former speaker'] },
  ], 'write')
  const inputs = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    inputs.push(JSON.parse(JSON.parse(init.body).input[0].content))
    return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'answer' }] }] })
  })
  const plain = { conversationId: localChat, turnId: randomUUID(), content: 'hello', model: 'gpt-4o' }
  const sendLocal = body => call({ ...b, Authorization: 'Bearer sk-fixture12345' }, localQuery + '&action=send', body)
  assert.deepEqual(await (await sendLocal(plain)).json(), {})
  assert.deepEqual(inputs[0].previous[0].speaker, { name: 'Former speaker', memberId: 'old-id' })
  assert.deepEqual(await (await sendLocal(plain)).json(), {})
  assert.equal(inputs.length, 1)
  assert.deepEqual(await (await sendLocal({ ...plain, turnId: randomUUID(), content: '@Former speaker hello' })).json(), {})
  assert.deepEqual(inputs[1].current.mentions, [{ memberId: 'old-id', name: 'Former speaker' }])
})
