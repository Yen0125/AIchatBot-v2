import { handleTeamEvents } from '../server/team-events.js'

export default { fetch: (request: Request) => handleTeamEvents(request) }
