import { handleKeys } from '../server/account-api.js'

export default { fetch: (request: Request) => handleKeys(request) }
