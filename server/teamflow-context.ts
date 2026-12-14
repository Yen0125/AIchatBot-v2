import { HttpError } from './provider.js'

type TeamFlowContextItem = {
  id: string
  name: string
  description?: string
}

type TeamFlowContext = {
  memberId: string
  project: TeamFlowContextItem
  task: TeamFlowContextItem | null
}

function matchesItem(value: unknown, id: string): value is TeamFlowContextItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return item.id === id && typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 240 &&
    (item.description === undefined || (typeof item.description === 'string' && item.description.length <= 2_000))
}

export async function fetchTeamFlowContext(
  projectId: string,
  memberId: string,
  taskId: string | null = null,
): Promise<TeamFlowContext> {
  const secret = process.env.MORU_TEAMFLOW_SECRET ?? ''
  const base = URL.parse(process.env.TEAMFLOW_BASE_URL ?? '')
  if (!/^[a-f0-9]{64}$/.test(secret) || secret === process.env.TEAMFLOW_MORU_SECRET ||
      !base || base.username || base.password ||
      (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
    throw new HttpError(503, 'TeamFlow 專題查詢尚未設定。', 'CONTEXT_UNAVAILABLE')
  }

  const signal = AbortSignal.timeout(5_000)
  const invalid = () => new HttpError(502, '無法從 TeamFlow 取得有效的專題資料。', 'CONTEXT_FAILED')
  try {
    const response = await fetch(new URL('/api/moru/project-context', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
      body: JSON.stringify({ projectId, memberId, taskId }),
      redirect: 'error',
      signal,
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 403) throw new HttpError(403, '無權查詢此專題。', 'CONTEXT_FORBIDDEN')
      if (response.status === 404) throw new HttpError(404, '找不到這個專題或任務。', 'CONTEXT_NOT_FOUND')
      throw invalid()
    }

    const data = await response.json() as Partial<TeamFlowContext> | null
    if (data?.memberId !== memberId || !matchesItem(data.project, projectId) ||
        (taskId === null ? data.task !== null : !matchesItem(data.task, taskId))) {
      throw invalid()
    }
    return { memberId, project: data.project, task: data.task ?? null }
  } catch (error) {
    if (signal.aborted) throw new HttpError(504, 'TeamFlow 專題查詢逾時。', 'CONTEXT_TIMEOUT')
    if (error instanceof HttpError && (error.status === 403 || error.status === 404)) throw error
    throw invalid()
  }
}
