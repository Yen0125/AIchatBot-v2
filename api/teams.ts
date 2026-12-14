import { handleTeams } from '../server/teams.js'

export default { fetch: (request: Request) => handleTeams(request) }
