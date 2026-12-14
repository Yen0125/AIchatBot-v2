export const providers = {
  openai: {
    label: 'OpenAI',
    keyLink: 'https://platform.openai.com/api-keys',
    keyLinkLabel: '前往 OpenAI 建立金鑰',
    keyPlaceholder: 'sk-…',
    keyFormatError: '請輸入以 sk- 開頭的 OpenAI API Key。',
  },
  gemini: {
    label: 'Google Gemini',
    keyLink: 'https://aistudio.google.com/apikey',
    keyLinkLabel: '前往 Google AI Studio 建立金鑰',
    keyPlaceholder: '貼上 Gemini API Key',
    keyFormatError: '請輸入 Google AI Studio 提供的 Gemini API Key。',
  },
} as const

export type Provider = keyof typeof providers
export type Model = string
export const imageModels = { openai: 'gpt-image-2.6-flare', gemini: 'gemini-3.1-flash-image' } as const
export const imageModelLabels = { openai: 'GPT Image 2.6 Flare', gemini: 'Nano Banana 2' } as const
export const maxUploadImageBytes = 2 * 1024 * 1024
export const maxImageRequestLength = Math.ceil(maxUploadImageBytes / 3) * 4 + 56_000

export interface ChatImage {
  id: string
  mimeType: string
}
export interface ModelOption {
  id: Model
  label: string
}

export type ModelCatalog = Record<Provider, { models: ModelOption[]; loading: boolean; error: string }>
export const modelUnavailableCode = 'MODEL_UNAVAILABLE'

export function isGeminiTextModel(id: string) {
  // Exclude aliases that Google now routes to newer models under different names.
  if (id === 'gemini-3.5-flash' || id === 'gemini-3.7-flash') return false
  return /^gemini-(?:2\.(?:0|5)|(?:[3-9]|[1-9]\d+)(?:\.\d+)?)-(?:pro|flash(?:-lite)?|hydrogen|neon|carbon|argon)(?:-preview(?:-\d{2}-\d{2,4})?)?$/.test(id)
}

export function isProviderKey(provider: Provider, key: string) {
  if (provider === 'openai') return /^sk-[!-~]{8,509}$/.test(key)
  return !key.startsWith('sk-') && /^[A-Za-z0-9_.-]{16,512}$/.test(key)
}

export function providerForModel(model: Model): Provider {
  return model.startsWith('gemini-') ? 'gemini' : 'openai'
}

export function findChatModel(id: unknown) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,127}$/.test(id)) return
  if (/(?:^|-)(?:audio|realtime|speech|tts|transcribe|transcription|embedding|image|live|robotics|computer-use|deep-research|search|moderation)(?:-|$)/.test(id)) return
  if (id.startsWith('gemini-')) return { provider: 'gemini', model: id } as const
  if (/^gpt-(?:4o|4\.1|[5-9]|[1-9]\d+)(?:[.-]|$)|^o\d+(?:-|$)|^chat-latest$|^chatgpt-4o-latest$/.test(id) && id !== 'o1-preview' && id !== 'o1-mini') {
    return { provider: 'openai', model: id } as const
  }
}

export function findRequestModel(id: unknown) {
  if (id === imageModels.openai) return { model: id, provider: 'openai', generateImage: true } as const
  if (id === imageModels.gemini) return { model: id, provider: 'gemini', generateImage: true } as const
  const model = findChatModel(id)
  if (model) return { ...model, generateImage: false }
}
export const maxMessageLength = 8000

export interface Account {
  provider: 'google' | 'chatgpt'
  name: string
  email: string | null
}

export interface ChatSession {
  account: Account | null
  googleEnabled: boolean
  localTestEnabled: boolean
  chatGPTEnabled: boolean
  scope: string
  savedKeys: Provider[]
  serverKeys: Provider[]
  keyVaultEnabled: boolean
}

export interface ChatHistory {
  conversations: Conversation[]
  session: ChatSession
}

export interface ConversationListPage extends ChatHistory {
  next: Pick<Conversation, 'updatedAt' | 'id'> | null
}

export interface Conversation {
  id: string
  title: string
  model: Model
  updatedAt: string
}

export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  image?: ChatImage
}

export interface Chat extends Conversation {
  messages: Message[]
}

export interface ChatPage extends Chat {
  before: number | null
  revision: number
}

export interface ChatTurn extends Chat {
  revision: number
  // A retried turn may predate the currently displayed page.
  reload?: boolean
}
