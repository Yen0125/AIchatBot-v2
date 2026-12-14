import { handleImage } from '../server/images.js'

export default { fetch: (request: Request) => handleImage(request) }
