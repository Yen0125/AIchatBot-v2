import { handleModels } from '../server/models.js'

export default { fetch: (request: Request) => handleModels(request) }
