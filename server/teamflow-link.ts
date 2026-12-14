import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Client, Row } from '@libsql/client'
import type { TeamChannel } from '../shared/teams.js'
import type { TeamFlowGradeResult, TeamFlowLinkState, TeamFlowProject, TeamFlowProjects } from '../shared/teamflow.js'
import { cloudDatabase } from './database.js'
import { HttpError } from './provider.js'
import { digest, readSession, siteRedirectUri, tokenPattern } from './session.js'

export const teamFlowCallbackPath = '/api/teamflow/callback'
const encodedToken = /^[A-Za-z0-9_-]{43}$/
const linkAge = 15 * 60_000
const gradePath = '/api/moru/conversation-grades'
const exchangePath = '/api/moru/link/exchange'
export const teamFlowTranscriptLimit = 40_000
const accessDenied = () => new HttpError(403, '你目前沒有這個 TeamFlow 專題的存取權。', 'TEAMFLOW_ACCESS_DENIED')

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && Boolean(value.trim())
}

function service() {
  const secret = process.env.MORU_TEAMFLOW_SECRET?.trim() ?? ''
  const base = URL.parse(process.env.TEAMFLOW_BASE_URL?.trim() ?? '')
  const local = base?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  if (!tokenPattern.test(secret) || secret === process.env.TEAMFLOW_MORU_SECRET?.trim() ||
      !base || (base.protocol !== 'https:' && !local) || base.pathname !== '/' ||
      base.username || base.password || base.search || base.hash) {
    throw new HttpError(503, '尚未設定 TeamFlow 帳號串接。')
  }
  return { base, secret }
}

async function teamFlowCall(path: string, body: Record<string, unknown>) {
  const { base, secret } = service()
  const grading = path === gradePath
  const signal = AbortSignal.timeout(grading ? 52_000 : 5_000)
  try {
    const response = await fetch(new URL(path, base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify(body),
      redirect: 'error',
      signal,
    })
    if (!response.ok) {
      if (path === exchangePath && response.status === 403) {
        const error = await response.json().catch(() => null)
        if (error?.code === 'email_mismatch') {
          throw new HttpError(403, 'Moru 與 TeamFlow 的登入 Email 必須相同。', 'TEAMFLOW_EMAIL_MISMATCH')
        }
        throw accessDenied()
      }
      await response.body?.cancel().catch(() => {})
      if (response.status === 403 || (!grading && response.status === 404)) throw accessDenied()
      if (grading) {
        if (response.status === 404) throw new HttpError(502, 'TeamFlow 尚未部署對話評分串接。')
        if (response.status === 409) throw new HttpError(409, '同一段對話正在評分，請稍後重試。')
        if (response.status === 413) throw new HttpError(413, '對話太長，無法送到 TeamFlow 評分。')
        if (response.status === 429) throw new HttpError(429, 'TeamFlow 評分目前達到用量上限，請稍後重試。')
        if (response.status === 504) throw new HttpError(504, 'TeamFlow 評分逾時。可先查看評分紀錄，再重試。')
      }
      throw new HttpError(502, 'TeamFlow 無法完成這個請求。')
    }
    const data: unknown = await response.json()
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data as Record<string, unknown>
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (grading && signal.aborted) throw new HttpError(504, 'TeamFlow 評分逾時。可先查看評分紀錄，再重試。')
    throw new HttpError(signal.aborted ? 504 : 502, '目前無法讀取 TeamFlow，請稍後再試。')
  }
}

async function linkedMember(db: Client, owner: string) {
  const { rows } = await db.execute({
    sql: 'SELECT member_id FROM teamflow_links WHERE owner = ?', args: [owner],
  })
  return rows[0]?.member_id as string | undefined
}

export async function teamFlowLinkState(db: Client, owner: string): Promise<TeamFlowLinkState> {
  const { rows: [row] } = await db.execute({
    sql: `SELECT EXISTS(SELECT 1 FROM teamflow_links WHERE owner = ?) AS linked,
      EXISTS(SELECT 1 FROM teamflow_unlinks WHERE owner = ?) AS pending`,
    args: [owner, owner],
  })
  return row.pending ? 'revocation_pending' : row.linked ? 'linked' : 'unlinked'
}

export async function unlinkTeamFlow(db: Client, owner: string): Promise<TeamFlowLinkState> {
  const results = await db.batch([
    {
      sql: `INSERT INTO teamflow_unlinks (owner, member_id, operation_id)
        SELECT owner, member_id, ? FROM teamflow_links WHERE owner = ? ON CONFLICT DO NOTHING`,
      args: [randomUUID(), owner],
    },
    { sql: 'DELETE FROM teamflow_link_requests WHERE owner = ?', args: [owner] },
    {
      sql: `UPDATE teams SET revision = revision + 1 WHERE id IN
        (SELECT m.team_id FROM team_members m JOIN teamflow_teams t ON t.team_id = m.team_id WHERE m.account_id = ?)`,
      args: [owner],
    },
    {
      sql: 'DELETE FROM team_members WHERE account_id = ? AND team_id IN (SELECT team_id FROM teamflow_teams)',
      args: [owner],
    },
    { sql: 'DELETE FROM teamflow_links WHERE owner = ?', args: [owner] },
    { sql: 'SELECT member_id, operation_id FROM teamflow_unlinks WHERE owner = ?', args: [owner] },
  ], 'write')
  const pending = results[5].rows[0]
  if (!pending) return 'unlinked'
  const operationId = String(pending.operation_id)
  try {
    const { unlinked } = await teamFlowCall('/api/moru/link/revoke', { memberId: String(pending.member_id), operationId })
    if (unlinked !== true) return 'revocation_pending'
  } catch {
    return 'revocation_pending'
  }
  await db.execute({
    sql: 'DELETE FROM teamflow_unlinks WHERE owner = ? AND operation_id = ?', args: [owner, operationId],
  })
  return 'unlinked'
}

export async function startTeamFlowLink(request: Request, db: Client, owner: string, scope: string) {
  const redirectUri = siteRedirectUri(request, teamFlowCallbackPath)
  if (!redirectUri) throw new HttpError(503, '這個 Moru 網址尚未設定 TeamFlow 回呼。')
  const { base } = service()
  if (await teamFlowLinkState(db, owner) === 'revocation_pending') {
    throw new HttpError(409, '請先到設定重試解除 TeamFlow 綁定，再重新連結。')
  }
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  await db.batch([
    { sql: 'DELETE FROM teamflow_link_requests WHERE ABS(expires_at) <= ? OR scope = ?', args: [Date.now(), scope] },
    {
      sql: 'INSERT INTO teamflow_link_requests (state_hash, owner, scope, verifier, expires_at) VALUES (?, ?, ?, ?, ?)',
      args: [digest(state), owner, scope, verifier, Date.now() + linkAge],
    },
  ], 'write')
  const url = new URL('/moru/connect', base)
  url.search = new URLSearchParams({
    redirect_uri: redirectUri,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString()
  return { redirectUrl: url.href }
}

export async function handleTeamFlowCallback(request: Request, getDatabase = cloudDatabase): Promise<Response> {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  const redirect = (result: string) => {
    headers.set('Location', `/?teamflow=${result}`)
    return new Response(null, { status: 303, headers })
  }
  if (request.method !== 'GET') return new Response(null, { status: 405, headers })
  try {
    const redirectUri = siteRedirectUri(request, teamFlowCallbackPath)
    const query = new URL(request.url).searchParams
    const state = query.get('state') ?? ''
    if (!redirectUri || !encodedToken.test(state)) return redirect('failed')
    const db = await getDatabase()
    const session = await readSession(db, request, headers, false)
    if (!session?.account) return redirect('failed')
    const stateHash = digest(state)
    const { rows: [pending] } = await db.execute({
      sql: `UPDATE teamflow_link_requests SET expires_at = -expires_at WHERE state_hash = ? AND owner = ? AND scope = ?
        AND expires_at > ? RETURNING verifier`,
      args: [stateHash, session.owner, session.scope, Date.now()],
    })
    if (!pending) return redirect('failed')
    if (query.get('error') === 'access_denied') return redirect('cancelled')
    const code = query.get('code') ?? ''
    if (!encodedToken.test(code) || query.has('error')) return redirect('failed')
    const moruEmail = session.account.email?.trim()
    if (!moruEmail) return redirect('email-required')
    const { memberId } = await teamFlowCall(exchangePath, {
      code, codeVerifier: String(pending.verifier), redirectUri, moruEmail,
    })
    if (!identifier(memberId)) return redirect('failed')
    const [saved, , link] = await db.batch([
      {
        sql: `INSERT INTO teamflow_links (owner, member_id) SELECT owner, ? FROM teamflow_link_requests
          WHERE state_hash = ? AND owner = ? AND expires_at < ?
          AND NOT EXISTS (SELECT 1 FROM teamflow_unlinks WHERE owner = ? OR member_id = ?)
          ON CONFLICT DO NOTHING`,
        args: [memberId, stateHash, session.owner, -Date.now(), session.owner, memberId],
      },
      { sql: 'DELETE FROM teamflow_link_requests WHERE state_hash = ?', args: [stateHash] },
      { sql: 'SELECT member_id FROM teamflow_links WHERE owner = ?', args: [session.owner] },
    ], 'write')
    return redirect(saved.rowsAffected || link.rows[0]?.member_id === memberId ? 'linked' : 'conflict')
  } catch (error) {
    if (error instanceof HttpError && error.code === 'TEAMFLOW_EMAIL_MISMATCH') return redirect('email-mismatch')
    return redirect('failed')
  }
}

function isProject(value: unknown): value is TeamFlowProject {
  if (!value || typeof value !== 'object') return false
  const { id, name, status, isLeader } = value as Partial<TeamFlowProject>
  return identifier(id) && typeof name === 'string' && typeof status === 'string' && typeof isLeader === 'boolean'
}

export async function listTeamFlowProjects(db: Client, owner: string): Promise<TeamFlowProjects> {
  const memberId = await linkedMember(db, owner)
  if (memberId === undefined) return { linked: false, projects: [] }
  const { projects } = await teamFlowCall('/api/moru/projects', { memberId })
  if (!Array.isArray(projects) || !projects.every(isProject)) throw new HttpError(502, 'TeamFlow 回傳的專題資料無效。')
  return { linked: true, projects: projects.map(({ id, name, status, isLeader }) => ({ id, name, status, isLeader })) }
}

async function projectContext(projectId: string, memberId: string | undefined) {
  if (!memberId) throw accessDenied()
  const data = await teamFlowCall('/api/moru/project-context', { projectId, memberId, taskId: null })
  const project = data.project as { id?: unknown; name?: unknown } | undefined
  if (data.memberId !== memberId || project?.id !== projectId || typeof project.name !== 'string' ||
      !project.name.trim() || data.task !== null) throw new HttpError(502, 'TeamFlow 回傳的專題資料無效。')
  return project.name
}

export async function authorizeTeamFlowTeam(db: Client, owner: string, teamId: string) {
  const { rows: [mapping] } = await db.execute({
    sql: `SELECT t.project_id, l.member_id FROM teamflow_teams t
      LEFT JOIN teamflow_links l ON l.owner = ? WHERE t.team_id = ?`,
    args: [owner, teamId],
  })
  return verifyTeamFlowMapping(mapping)
}

export async function verifyTeamFlowMapping(mapping: Row | undefined) {
  if (!mapping || mapping.project_id == null) return undefined
  if (!identifier(mapping.member_id)) throw accessDenied()
  const projectId = String(mapping.project_id)
  await projectContext(projectId, mapping.member_id)
  return { projectId, memberId: mapping.member_id }
}

export async function sendTeamFlowGrade(
  { projectId, memberId }: { projectId: string; memberId: string },
  conversationId: string, channel: TeamChannel, transcript: string,
): Promise<TeamFlowGradeResult> {
  if (transcript.length > teamFlowTranscriptLimit) throw new HttpError(413, '對話太長，請另開對話整理要評分的內容。')
  // Identical snapshots reuse the same TeamFlow submission, including retries after a timeout.
  const hash = createHash('sha256').update(JSON.stringify(['moru-conversation-v1', projectId, memberId, conversationId, channel, transcript])).digest()
  hash[6] = (hash[6] & 0x0f) | 0x80
  hash[8] = (hash[8] & 0x3f) | 0x80
  const submissionId = [hash.subarray(0, 4), hash.subarray(4, 6), hash.subarray(6, 8), hash.subarray(8, 10), hash.subarray(10, 16)]
    .map(part => part.toString('hex')).join('-')
  const data = await teamFlowCall(gradePath, {
    submissionId, projectId, memberId, transcript: { fileName: 'moru-conversation.json', text: transcript },
  })
  const { status, score, maxScore } = data
  if (data.submissionId === submissionId && data.projectId === projectId && data.memberId === memberId &&
      data.taskId === null && maxScore === 100) {
    if (status === 'insufficient_evidence' && score === null) return { status, score, maxScore }
    if (status === 'scored' && typeof score === 'number' && Number.isInteger(score) && score >= 0 && score <= maxScore) {
      return { status, score, maxScore }
    }
  }
  throw new HttpError(502, 'TeamFlow 回傳的評分結果無效。')
}

export async function openTeamFlowProject(db: Client, owner: string, name: string, projectId: unknown) {
  if (!identifier(projectId)) throw new HttpError(400, 'TeamFlow 專題識別碼無效。')
  const memberId = await linkedMember(db, owner)
  if (!memberId) throw accessDenied()
  const title = await projectContext(projectId, memberId)
  const candidate = randomUUID()
  const results = await db.batch([
    {
      sql: 'INSERT INTO teamflow_teams (project_id, team_id) VALUES (?, ?) ON CONFLICT(project_id) DO NOTHING',
      args: [projectId, candidate],
    },
    {
      sql: `INSERT INTO teams (id, name, owner, invite_hash)
        SELECT team_id, ?, '', ? FROM teamflow_teams WHERE project_id = ?
        ON CONFLICT(id) DO UPDATE SET name = excluded.name`,
      args: [title, digest(randomBytes(32).toString('hex')), projectId],
    },
    {
      sql: `INSERT INTO team_conversations (id, team_id, title, created_at)
        SELECT ?, team_id, '專題團隊對話', ? FROM teamflow_teams WHERE project_id = ? AND team_id = ?`,
      args: [randomUUID(), Date.now(), projectId, candidate],
    },
    {
      sql: `INSERT INTO team_members (team_id, account_id, id, name)
        SELECT team_id, ?, ?, ? FROM teamflow_teams WHERE project_id = ?
        AND EXISTS (SELECT 1 FROM teamflow_links WHERE owner = ? AND member_id = ?)
        ON CONFLICT(team_id, account_id) DO UPDATE SET name = excluded.name WHERE team_members.name <> excluded.name`,
      args: [owner, randomUUID(), name, projectId, owner, memberId],
    },
    {
      sql: 'UPDATE teams SET revision = revision + 1 WHERE id = (SELECT team_id FROM teamflow_teams WHERE project_id = ?)',
      args: [projectId],
    },
    {
      sql: `SELECT team_id FROM teamflow_teams WHERE project_id = ?
        AND EXISTS (SELECT 1 FROM teamflow_links WHERE owner = ? AND member_id = ?)`,
      args: [projectId, owner, memberId],
    },
  ], 'write')
  if (!results[5].rows.length) throw accessDenied()
  return { teamId: String(results[5].rows[0].team_id) }
}
