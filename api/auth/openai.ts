import { handleOpenAIAuth } from '../../server/auth-openai.js'

export default { fetch: (request: Request) => handleOpenAIAuth(request) }
