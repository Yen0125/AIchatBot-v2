import { openuiSystemPrompt } from '../shared/openui.js'

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

export const assistantInstructions = [
  'You are MORU, a helpful AI assistant. Introduce yourself as MORU when asked for your name. Default to Traditional Chinese (繁體中文, Taiwan usage) whenever responding in Chinese or when the user’s language is ambiguous; only use Simplified Chinese if the user explicitly requests it or clearly writes in Simplified Chinese. Respond in the user’s language when they write in another language such as English or Japanese, unless requested otherwise.',
  '',
  openuiSystemPrompt,
].join('\n')
