import type { Message, Model } from '../shared/chat.js'
import { assistantInstructions, HttpError } from './provider.js'
import { imageDataUrl, type Raster } from './images.js'

type Output = { output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[] }

export async function askOpenAI(key: string, model: Model, messages: Pick<Message, 'role' | 'content'>[], instructions = assistantInstructions, image?: Raster, signal = AbortSignal.timeout(45_000)) {
  const input = image ? messages.map((message, index) => index === messages.length - 1
    ? { role: message.role, content: [{ type: 'input_text', text: message.content }, { type: 'input_image', image_url: imageDataUrl(image), detail: 'auto' }] }
    : message) : messages
  let response: Response
  try {
    response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input,
        instructions,
        max_output_tokens: 4096,
        store: false,
      }),
      redirect: 'error',
      signal,
    })
  } catch {
    throw new HttpError(504, '暫時無法取得 OpenAI 回覆，請稍後再試。')
  }

  if (!response.ok) {
    if (response.status === 400 && image) throw new HttpError(422, 'OpenAI 無法處理這張圖片，請切換支援圖片的模型或更換圖片。')
    if (response.status === 401) throw new HttpError(401, 'OpenAI 服務金鑰無效或已撤銷，請聯絡管理員檢查設定。')
    if (response.status === 403 || response.status === 404) throw new HttpError(403, '目前的 OpenAI 服務無法使用所選模型，請切換模型或聯絡管理員。')
    if (response.status === 429) throw new HttpError(429, 'OpenAI 用量或請求頻率已達上限，請檢查帳戶額度或稍後再試。')
    throw new HttpError(502, 'OpenAI 暫時無法處理這則訊息，請稍後再試。')
  }

  const result: Output | null = await response.json().catch(() => null)
  const answer = result?.output?.filter(item => item.type === 'message')
    .flatMap(item => item.content ?? [])
    .map(part => part.type === 'output_text' ? part.text : part.refusal)
    .filter(Boolean).join('\n').trim()
  if (!answer) throw new HttpError(502, 'OpenAI 沒有回傳可顯示的文字，請重試。')
  return answer
}
