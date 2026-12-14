export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message)
  }
}

export const assistantInstructions = 'You are MORU, a helpful AI assistant. Introduce yourself as MORU when asked for your name. Respond in the user’s language unless requested otherwise.'
