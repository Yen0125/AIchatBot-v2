import { accountEndpoint } from './account-api.js'
import { HttpError } from './provider.js'
import { verifyTeamFlowMapping } from './teamflow-link.js'

export const handleTeamEvents = accountEndpoint(async (request, db, owner, _name, headers, scope) => {
  if (request.method !== 'GET') throw new HttpError(405, '不支援的操作。')
  const legacy = request.headers.get('accept')?.includes('text/event-stream')
  if (!legacy && request.headers.get('x-lumina-session') !== scope) {
    throw new HttpError(401, '登入狀態已變更，請重新整理頁面。', 'SESSION_CHANGED')
  }
  const url = new URL(request.url)
  const team = url.searchParams.get('team')
  if (!team || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(team)) throw new HttpError(400, '識別碼無效。')
  const { rows: [row] } = await db.execute({
    sql: `SELECT t.revision, p.project_id, l.member_id FROM teams t
      JOIN team_members m ON m.team_id = t.id AND m.account_id = ?
      LEFT JOIN teamflow_teams p ON p.team_id = t.id
      LEFT JOIN teamflow_links l ON p.project_id IS NOT NULL AND l.owner = m.account_id
      WHERE t.id = ?`, args: [owner, team],
  })
  if (!row) throw new HttpError(404, '找不到團隊。')
  await verifyTeamFlowMapping(row)
  const since = request.headers.get('last-event-id') || url.searchParams.get('since')
  const changed = String(row.revision) !== since
  if (legacy) {
    // Older tabs reconnect using EventSource's built-in retry after EOF.
    headers.set('Content-Type', 'text/event-stream; charset=utf-8')
    const event = changed ? `id: ${row.revision}\nevent: team\ndata: ${row.revision}\n\n` : ''
    return new Response(`retry: 5000\n\n${event}`, { headers })
  }
  return changed ? Response.json({ revision: Number(row.revision) }, { headers }) : new Response(null, { status: 204, headers })
}, false)
