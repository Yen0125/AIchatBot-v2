import { handleTeamFlowStatus } from '../../server/teamflow-status.js'
import { handleTeamFlowCallback, teamFlowCallbackPath } from '../../server/teamflow-link.js'

export default {
  fetch(request: Request) {
    const url = new URL(request.url)
    return url.pathname === teamFlowCallbackPath || url.searchParams.get('teamflow_callback') === '1'
      ? handleTeamFlowCallback(request) : handleTeamFlowStatus(request)
  },
}
