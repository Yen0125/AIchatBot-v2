import { handleAuth } from '../../server/auth.js'

export default { fetch: (request: Request) => handleAuth(request) }
