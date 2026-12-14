import { modelUnavailableCode, type Message, type Model } from '../shared/chat.js'
import { assistantInstructions, HttpError } from './provider.js'
import type { Raster } from './images.js'

interface GeminiOutput {
  promptFeedback?: { blockReason?: string }
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]
}

export async function askGemini(key: string, model: Model, messages: Pick<Message, 'role' | 'content'>[], instructions = assistantInstructions, image?: Raster, signal = AbortSignal.timeout(45_000)) {
  let response: Response
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: messages.map(({ role, content }, index) => ({
          role: role === 'assistant' ? 'model' : 'user',
          parts: [{ text: content }, ...(image && index === messages.length - 1
            ? [{ inlineData: { mimeType: image.mimeType, data: image.bytes.toString('base64') } }] : [])],
        })),
        generationConfig: { maxOutputTokens: 4096 },
      }),
      redirect: 'error',
      signal,
    })
  } catch {
    throw new HttpError(504, '暫時無法取得 Gemini 回覆，請稍後再試。')
  }

  if (!response.ok) {
    if (response.status === 400) {
      const payload: { error?: { details?: { reason?: string }[] } } | null = await response.json().catch(() => null)
      if (payload?.error?.details?.some(detail => detail.reason === 'API_KEY_INVALID')) {
        throw new HttpError(401, 'Gemini API Key 無效，請更新設定。')
      }
      if (image) throw new HttpError(422, 'Gemini 無法處理這張圖片，請切換支援圖片的模型或更換圖片。')
      throw new HttpError(400, 'Gemini 無法接受這個請求，請檢查金鑰和專案設定後再試。')
    }
    if (response.status === 401) throw new HttpError(401, 'Gemini API Key 無效或已撤銷，請更新設定。')
    if (response.status === 403) throw new HttpError(403, 'Gemini 拒絕存取，請確認 Google AI Studio 專案及 API Key 的權限。')
    if (response.status === 404) throw new HttpError(404, '此 Gemini 模型目前無法在你的專案使用。已從這次的模型清單隱藏，請選擇其他模型。', modelUnavailableCode)
    if (response.status === 429) throw new HttpError(429, 'Gemini 用量或請求頻率已達上限，請檢查專案額度或稍後再試。')
    throw new HttpError(502, 'Gemini 暫時無法處理這則訊息，請稍後再試。')
  }

  const result: GeminiOutput | null = await response.json().catch(() => null)
  const candidate = result?.candidates?.[0]
  const answer = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('').trim()
  if (answer) return answer
  if (result?.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') {
    throw new HttpError(422, 'Gemini 沒有回覆這則訊息，請調整內容後再試。')
  }
  if (candidate?.finishReason === 'MAX_TOKENS') {
    throw new HttpError(422, 'Gemini 在產生文字前已達輸出上限，請縮短問題或切換較快的模型。')
  }
  throw new HttpError(502, 'Gemini 沒有回傳可顯示的文字，請重試。')
}
