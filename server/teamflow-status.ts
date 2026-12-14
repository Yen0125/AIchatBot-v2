import { timingSafeEqual } from 'node:crypto'

const secretFormat = /^[a-f0-9]{64}$/

export async function handleTeamFlowStatus(request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' }
  if (request.method !== 'GET') {
    return Response.json({ error: '請使用 GET。' }, { status: 405, headers: { ...headers, Allow: 'GET' } })
  }

  const expected = process.env.TEAMFLOW_MORU_SECRET ?? ''
  if (!secretFormat.test(expected) || expected === process.env.MORU_TEAMFLOW_SECRET) {
    return Response.json({ status: 'unavailable' }, { status: 503, headers })
  }

  const supplied = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1] ?? ''
  if (!secretFormat.test(supplied) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return Response.json({ error: 'TeamFlow 服務憑證無效。' }, { status: 401, headers })
  }

  return Response.json({ status: 'ok' }, { headers })
}
