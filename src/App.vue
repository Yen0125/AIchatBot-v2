<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import ChatMarkdown from './ChatMarkdown.vue'
import {
  BookOpen, Check, CircleAlert, Code2, Copy, Lightbulb,
  LoaderCircle, LogOut, Menu, MessageSquare, Moon, PanelLeftClose, PanelLeftOpen, PenLine, Plus, Send, Settings,
  Sun, Trash2, UserRound, Users, X,
} from '@lucide/vue'
import { imageModels, maxMessageLength, modelUnavailableCode, providerForModel, providers, type ChatPage, type ChatTurn, type ChatHistory, type ChatSession, type Conversation, type Model, type Provider } from '../shared/chat'
import { accountApi, chatApi, ChatError, clearEmbedTokens, getEmbedAccountToken, requestJson, setEmbedAccountToken } from './api'
import type { ConversationListPage } from '../shared/chat'
import { useModelCatalog } from './model-catalog'
import ModelPicker from './ModelPicker.vue'
import ChatPicture from './ChatPicture.vue'
import ImageComposer from './ImageComposer.vue'
import ImageModelPicker from './ImageModelPicker.vue'
import MoruCompanion from './MoruCompanion.vue'
import MoruPortrait, { type MoruMood } from './MoruPortrait.vue'
import TeamWorkspace from './TeamWorkspace.vue'
import GeneralSettings from './GeneralSettings.vue'
import { loadPreferences, savePreferences } from './preferences'
import googleMark from './assets/google-g.png'
import chatGPTMark from './assets/chatgpt-logo.svg'

const suggestions = [
  { label: '激發靈感', description: '為新點子找個有趣的起點', icon: Lightbulb, color: 'violet', prompt: '幫我發想五個有趣的週末小專案，每個都能在一天內完成。' },
  { label: '潤飾文字', description: '把想說的話寫得更清楚', icon: PenLine, color: 'rose', prompt: '請幫我潤飾一段文字，讓語氣自然、清楚。請先請我貼上原文。' },
  { label: '協助寫程式', description: '解釋程式碼或一起除錯', icon: Code2, color: 'blue', prompt: '以 Vue 3 和 TypeScript 為例，解釋 computed 和 watch 的差異，並各舉一個實際例子。' },
  { label: '探索新知', description: '把複雜的主題變簡單', icon: BookOpen, color: 'green', prompt: '用生活中的比喻解釋大型語言模型如何產生文字。' },
]

const embedded = window.self !== window.top
const darkTheme = ref(document.documentElement.dataset.theme === 'dark')
const themeButtonLabel = computed(() => darkTheme.value ? '切換至淺色模式' : '切換至深色模式')

function toggleTheme() {
  darkTheme.value = !darkTheme.value
  const theme = darkTheme.value ? 'dark' : 'light'
  const root = document.documentElement
  root.dataset.theme = theme
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content',
    getComputedStyle(root).getPropertyValue('--canvas').trim())
  try {
    localStorage.setItem('moru-theme', theme)
  } catch {
    // The current page keeps its theme even when storage is blocked.
  }
}

const conversations = ref<Conversation[]>([])
const nextHistory = ref<ConversationListPage['next']>(null)
const loadingMoreHistory = ref(false)
const historyPageError = ref('')
const session = ref<ChatSession>()
const authNotice = ref('')
const googleAuthorizing = ref(false)
const googleEmbedAttempt = ref<{ secret: string; url: string }>()
const current = ref<ChatPage | null>(null)
const olderLoading = ref(false)
const selectedModel = ref<Model>('')
const { catalog, preferredProvider, reconcile, refreshModels, removeUnavailableGeminiModel } = useModelCatalog(session, selectedModel)
const serverKeys = computed(() => session.value?.serverKeys ?? [])
const activeProvider = computed(() => {
  if (selectedModel.value) return providerForModel(selectedModel.value)
  const preferred = preferredProvider.value
  return hasKey(preferred) ? preferred : (['openai', 'gemini'] as const).find(hasKey) ?? preferred
})
const hasActiveKey = computed(() => hasKey(activeProvider.value))
const configuredProviders = computed(() => (['openai', 'gemini'] as const).filter(hasKey))
const hasAnyKey = computed(() => configuredProviders.value.length > 0)
const loggingOut = ref(false)
const brandPetted = ref(false)
const teamSending = ref(false)
const justReplied = ref(false)
const companionReaction = ref<MoruMood | null>(null)
const companionPhrase = ref('')
let brandPetTimer: number | undefined
let replyMoodTimer: number | undefined
let reactionTimer: number | undefined
const preferences = ref(loadPreferences())
const teamMode = ref(preferences.value.startInTeams)
const teamSource = ref(preferences.value.teamSource)
const draft = ref('')
const draftImage = ref('')
const generateImage = ref(false)
const imageProvider = ref<Provider>('openai')
const readingImage = ref(false)
const canSendDraft = computed(() => Boolean(draft.value.trim() || (draftImage.value && !generateImage.value)) && !readingImage.value)
const error = ref('')
const listError = ref('')
const listLoading = ref(true)
const pageLoading = ref(false)
const sidebarOpen = ref(false)
const sidebarCollapsed = ref(false)
const sending = ref(false)
const pendingMessage = ref('')
const pendingImage = ref('')
const pendingGeneration = ref(false)
const copied = ref('')
const composer = ref<HTMLTextAreaElement>()
const scrollArea = ref<HTMLElement>()
const sidebarToggle = ref<HTMLButtonElement>()
const sidebarDismiss = ref<HTMLButtonElement>()
const generalSettings = ref<InstanceType<typeof GeneralSettings>>()
const deleteDialog = ref<HTMLDialogElement>()
const deleteTarget = ref<Conversation>()
const deleting = ref(false)
const deleteError = ref('')
let selection = 0
let checkingSession = false
let disposed = false
let stopEmbedPoll: (() => void) | undefined
let retry: { id: string; turnId: string; content: string; isNew: boolean; model: Model; image?: string } | undefined

const isWelcome = computed(() => !current.value && !pendingMessage.value && !pageLoading.value)
const liveMood = computed<MoruMood>(() => {
  if (sending.value && pendingGeneration.value) return 'generating'
  if (sending.value || teamSending.value) return 'thinking'
  if (error.value) return 'error'
  if (justReplied.value) return 'happy'
  if (companionReaction.value) return companionReaction.value
  if (draft.value.trim().length > 0) return 'listening'
  return 'idle'
})

function notifyParentMood(mood: MoruMood, phrase = '') {
  if (!embedded) return
  try {
    window.parent.postMessage({ type: 'moru:state', state: mood, ...(phrase ? { phrase } : {}) }, '*')
  } catch {
    // Ignore cross-frame messaging restrictions.
  }
}

watch(liveMood, mood => {
  notifyParentMood(mood, mood === companionReaction.value ? companionPhrase.value : '')
}, { immediate: true })

function onCompanionReact(mood: MoruMood, phrase: string) {
  window.clearTimeout(reactionTimer)
  companionReaction.value = mood
  companionPhrase.value = phrase
  notifyParentMood(mood, phrase)
  reactionTimer = window.setTimeout(() => {
    companionReaction.value = null
    companionPhrase.value = ''
  }, 2400)
}

function petBrandMoru() {
  window.clearTimeout(brandPetTimer)
  brandPetted.value = true
  notifyParentMood('petted', '嘿嘿～有我在喔！')
  brandPetTimer = window.setTimeout(() => { brandPetted.value = false }, 1200)
}

function celebrateReply() {
  window.clearTimeout(replyMoodTimer)
  justReplied.value = true
  replyMoodTimer = window.setTimeout(() => { justReplied.value = false }, 3500)
}

async function loadHistory() {
  listLoading.value = true
  listError.value = ''
  try {
    const history = await chatApi<ConversationListPage>(undefined, undefined, { view: 'list' })
    if (session.value && session.value.scope !== history.session.scope) {
      window.location.reload()
      return
    }
    session.value = history.session
    conversations.value = history.conversations
    nextHistory.value = history.next
    historyPageError.value = ''
  } catch (cause) {
    listError.value = messageFor(cause)
  } finally {
    listLoading.value = false
  }
}

async function loadMoreHistory() {
  const cursor = nextHistory.value
  if (!cursor || !session.value || loadingMoreHistory.value || listLoading.value) return
  loadingMoreHistory.value = true
  historyPageError.value = ''
  try {
    const query = new URLSearchParams({ view: 'list', afterTime: cursor.updatedAt, afterId: cursor.id })
    const page = await accountApi<Omit<ConversationListPage, 'session'>>(`/api/chat?${query}`, session.value.scope)
    if (cursor !== nextHistory.value) return
    const known = new Set(conversations.value.map(item => item.id))
    conversations.value.push(...page.conversations.filter(item => !known.has(item.id)))
    nextHistory.value = page.next
  } catch (cause) {
    if (cursor === nextHistory.value) historyPageError.value = messageFor(cause)
  } finally {
    loadingMoreHistory.value = false
  }
}

async function checkSession() {
  if (!session.value || checkingSession || googleAuthorizing.value || (embedded && !session.value.account)) return
  checkingSession = true
  try {
    const history = await chatApi<Pick<ChatHistory, 'session'>>(undefined, undefined, { view: 'session' })
    if (session.value.scope !== history.session.scope) window.location.reload()
    else session.value = history.session
  } catch {
    // An offline tab can keep its current view. Its next write still checks the session on the server.
  } finally {
    checkingSession = false
  }
}

async function prepareGoogleEmbedSignIn() {
  try {
    const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
    const secret = hex(crypto.getRandomValues(new Uint8Array(32)))
    const challenge = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))))
    googleEmbedAttempt.value = { secret, url: '/api/auth/google?embed=' + challenge }
  } catch {
    googleEmbedAttempt.value = undefined
    authNotice.value = '無法準備 Google 授權，請重新整理後再試。'
  }
}

watch(() => embedded && session.value?.googleEnabled && !session.value.account, eligible => {
  if (eligible) void prepareGoogleEmbedSignIn()
})

async function signInFromEmbed(event: MouseEvent) {
  const attempt = googleEmbedAttempt.value
  if (!attempt || googleAuthorizing.value) {
    event.preventDefault()
    return
  }
  googleAuthorizing.value = true
  sidebarOpen.value = false
  try {
    await waitForGoogleEmbedSignIn(attempt.secret)
  } finally {
    await prepareGoogleEmbedSignIn()
    googleAuthorizing.value = false
  }
}

async function waitForGoogleEmbedSignIn(secret: string) {
  authNotice.value = '請在授權分頁完成 Google 登入，再回到聊天視窗。'
  let wakePoll: (() => void) | undefined
  const onReturn = () => {
    if (!document.hidden) wakePoll?.()
  }
  window.addEventListener('focus', onReturn)
  document.addEventListener('visibilitychange', onReturn)
  try {
    const deadline = Date.now() + 5 * 60_000
    while (!disposed && Date.now() < deadline) {
      await new Promise<void>(resolve => {
        const timer = window.setTimeout(() => {
          wakePoll = undefined
          stopEmbedPoll = undefined
          resolve()
        }, 1800)
        wakePoll = () => {
          window.clearTimeout(timer)
          wakePoll = undefined
          stopEmbedPoll = undefined
          resolve()
        }
        stopEmbedPoll = wakePoll
      })
      if (disposed) return
      const result = await requestJson<{ status: 'pending' | 'failed' | 'signed-in'; scope?: string; embedToken?: string }>('/api/auth/google', {
        method: 'POST',
        headers: { 'X-Lumina-Handoff': secret },
        signal: AbortSignal.timeout(10_000),
      })
      if (disposed) return
      if (result.status === 'pending') continue
      if (result.status === 'failed') {
        authNotice.value = 'Google 授權未完成，請重試。'
        return
      }
      setEmbedAccountToken('')
      let history = await chatApi<Pick<ChatHistory, 'session'>>(undefined, undefined, { view: 'session' })
      if (history.session.account && history.session.scope === result.scope) {
        window.location.reload()
        return
      }
      if (result.embedToken) {
        setEmbedAccountToken(result.embedToken)
        history = await chatApi<Pick<ChatHistory, 'session'>>(undefined, undefined, { view: 'session' })
        if (history.session.account && history.session.scope === result.scope) {
          window.location.reload()
          return
        }
        setEmbedAccountToken('')
      }
      authNotice.value = 'Google 授權已完成，但瀏覽器封鎖了內嵌登入，請點右上角在新分頁開啟 MORU。'
      return
    }
    authNotice.value = 'Google 授權等待逾時，請重試。'
  } catch {
    authNotice.value = '暫時無法完成內嵌 Google 登入，請重試。'
  } finally {
    stopEmbedPoll = undefined
    window.removeEventListener('focus', onReturn)
    document.removeEventListener('visibilitychange', onReturn)
  }
}

async function handleLogout(event: Event) {
  if (!embedded || !getEmbedAccountToken() || !session.value) return
  event.preventDefault()
  if (loggingOut.value) return
  loggingOut.value = true
  try {
    await requestJson('/api/auth/logout', {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-Lumina-Session': session.value.scope },
    })
  } catch {
    // Still clear local embed token so the user can return to guest mode cleanly.
  } finally {
    clearEmbedTokens()
    loggingOut.value = false
    window.location.reload()
  }
}

async function scopedChatApi<T>(id: string, init?: RequestInit, query?: Record<string, string>) {
  const headers = new Headers(init?.headers)
  headers.set('X-Lumina-Session', session.value?.scope ?? '')
  try {
    return await chatApi<T>(id, { ...init, headers }, query)
  } catch (cause) {
    if (cause instanceof ChatError && cause.code === 'SESSION_CHANGED') {
      clearEmbedTokens()
      window.location.reload()
    }
    throw cause
  }
}

function messageFor(cause: unknown) {
  return cause instanceof ChatError ? cause.message : '發生錯誤，請稍後再試。'
}

function focusComposer() {
  void nextTick(() => composer.value?.focus())
}

function showSidebar() {
  sidebarOpen.value = true
  void nextTick(() => sidebarDismiss.value?.focus())
}

function hideSidebar() {
  sidebarOpen.value = false
  sidebarToggle.value?.focus()
}

function newChat() {
  if (sending.value || teamSending.value) return
  teamMode.value = false
  selection++
  pageLoading.value = false
  current.value = null
  draft.value = ''
  draftImage.value = ''
  generateImage.value = false
  error.value = ''
  retry = undefined
  sidebarOpen.value = false
  focusComposer()
}

async function openChat(item: Conversation) {
  if (sending.value || teamSending.value) return
  teamMode.value = false
  sidebarOpen.value = false
  if (current.value?.id === item.id && !pageLoading.value) return
  const request = ++selection
  pageLoading.value = true
  error.value = ''
  try {
    const chat = await scopedChatApi<ChatPage>(item.id, undefined, { view: 'page' })
    if (request !== selection) return
    current.value = chat
    selectedModel.value = chat.model
    reconcile()
    draft.value = ''
    draftImage.value = ''
    generateImage.value = false
    retry = undefined
  } catch (cause) {
    if (request === selection) error.value = messageFor(cause)
  } finally {
    if (request === selection) pageLoading.value = false
  }
}

async function loadOlder() {
  const chat = current.value
  if (!chat || chat.before === null || olderLoading.value || sending.value || pageLoading.value) return
  const view = selection
  olderLoading.value = true
  try {
    const page = await scopedChatApi<ChatPage>(chat.id, undefined, { view: 'page', before: String(chat.before) })
    if (current.value !== chat || view !== selection) return
    const area = scrollArea.value
    const height = area?.scrollHeight ?? 0
    const top = area?.scrollTop ?? 0
    chat.messages.unshift(...page.messages)
    chat.before = page.before
    await nextTick()
    if (area && current.value === chat) area.scrollTop = top + area.scrollHeight - height
  } catch (cause) {
    if (view === selection) error.value = messageFor(cause)
  } finally {
    olderLoading.value = false
  }
}

function showTeams() {
  reconcile()
  teamMode.value = !teamMode.value
}

function hasKey(provider: Provider) {
  return serverKeys.value.includes(provider)
}

function teamFlowUnlinked() {
  if (teamSource.value !== 'teamflow') return
  teamMode.value = false
  teamSource.value = 'local'
}

function choosePrompt(prompt: string) {
  draft.value = prompt
  error.value = ''
  focusComposer()
}

function handleOpenUIAction(prompt: string) {
  const trimmed = prompt.trim()
  if (!trimmed) return
  draft.value = trimmed
  generateImage.value = false
  error.value = ''
  if (!sending.value && !pageLoading.value && !listLoading.value && hasAnyKey.value) {
    void sendMessage()
  } else {
    focusComposer()
  }
}

async function sendMessage() {
  if (!canSendDraft.value || sending.value || pageLoading.value || listLoading.value) return
  const photo = draftImage.value || undefined
  const prompt = draft.value.trim()
  const content = prompt || '請描述這張圖片。'
  const provider = generateImage.value ? imageProvider.value : activeProvider.value
  if (listError.value) return loadHistory()
  if (generateImage.value ? !hasKey(provider) : !hasAnyKey.value) {
    error.value = generateImage.value
      ? `目前尚未開放 ${providers[provider].label} 圖片生成服務。`
      : 'AI 服務尚未就緒，請聯絡管理員設定伺服器金鑰。'
    return
  }

  const model = generateImage.value ? imageModels[provider] : selectedModel.value
  if (!generateImage.value && !catalog.value[activeProvider.value].models.some(item => item.id === model)) {
    error.value = '請等候模型清單載入，或重新整理清單後選擇模型。'
    return
  }
  const id = current.value?.id ?? retry?.id ?? crypto.randomUUID()
  if (!retry || retry.id !== id || retry.content !== content || retry.model !== model || retry.image !== photo) {
    retry = { id, turnId: crypto.randomUUID(), content, model, isNew: !current.value, image: photo }
  }
  const turn = retry
  pendingMessage.value = content
  pendingImage.value = photo ?? ''
  pendingGeneration.value = generateImage.value
  draft.value = ''
  draftImage.value = ''
  error.value = ''
  sending.value = true
  try {
    const chat = await scopedChatApi<ChatTurn>(id, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(turn),
    }, { view: 'turn' })
    const previous = current.value
    if (chat.reload || chat.revision !== (previous?.revision ?? 0) + 1) {
      current.value = await scopedChatApi<ChatPage>(id, undefined, { view: 'page' })
    } else {
      current.value = { ...chat, before: previous?.before ?? null, messages: [...(previous?.messages ?? []), ...chat.messages] }
    }
    const { title, model: savedModel, updatedAt } = current.value
    const summary = { id, title, model: savedModel, updatedAt }
    conversations.value = [summary, ...conversations.value.filter(item => item.id !== id)]
    retry = undefined
    celebrateReply()
  } catch (cause) {
    if (!draft.value) draft.value = prompt
    if (photo && !draftImage.value) draftImage.value = photo
    if (cause instanceof ChatError && cause.code === modelUnavailableCode) removeUnavailableGeminiModel(model)
    if (cause instanceof ChatError && cause.status === 409 && current.value) {
      try {
        const latest = await scopedChatApi<ChatPage>(id, undefined, { view: 'page' })
        current.value = latest
        error.value = '已載入最新對話，可以重新送出訊息。'
      } catch {
        error.value = cause.message
      }
    } else {
      error.value = messageFor(cause)
    }
  } finally {
    sending.value = false
    pendingMessage.value = ''
    pendingImage.value = ''
    pendingGeneration.value = false
  }
}

function onComposerKey(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229 ||
      window.matchMedia('(hover: none) and (pointer: coarse)').matches) return
  event.preventDefault()
  void sendMessage()
}

function askDelete(item: Conversation) {
  deleteTarget.value = item
  deleteError.value = ''
  deleteDialog.value?.showModal()
}

async function deleteChat() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  try {
    await scopedChatApi(target.id, { method: 'DELETE' })
    conversations.value = conversations.value.filter(item => item.id !== target.id)
    deleteDialog.value?.close()
    if (current.value?.id === target.id) newChat()
  } catch (cause) {
    deleteError.value = messageFor(cause)
  } finally {
    deleting.value = false
  }
}

async function copyMessage(id: string, content: string) {
  try {
    await navigator.clipboard.writeText(content)
    copied.value = id
    window.setTimeout(() => { if (copied.value === id) copied.value = '' }, 1800)
  } catch {
    error.value = '無法存取剪貼簿，請選取文字後手動複製。'
  }
}

watch(generateImage, enabled => {
  if (enabled) imageProvider.value = configuredProviders.value.includes(activeProvider.value) ? activeProvider.value
    : configuredProviders.value[0] ?? activeProvider.value
})

watch(() => Boolean(session.value?.account), signedIn => {
  if (signedIn) sidebarCollapsed.value = preferences.value.collapseSidebar
})
watch(preferences, savePreferences, { deep: true })
watch(() => preferences.value.collapseSidebar, value => {
  if (session.value?.account) sidebarCollapsed.value = value
})

watch([current, pendingMessage, pageLoading], () => {
  void nextTick(() => scrollArea.value?.scrollTo({ top: scrollArea.value.scrollHeight }))
})
watch(draft, () => {
  void nextTick(() => {
    if (!composer.value) return
    composer.value.style.height = 'auto'
    composer.value.style.height = `${Math.min(composer.value.scrollHeight, 156)}px`
  })
})
onMounted(() => {
  const url = new URL(window.location.href)
  const notices = new Map([
    ['cancelled', '已取消 Google 登入。'],
    ['failed', 'Google 登入失敗，請重新登入。'],
    ['unavailable', '這個網址尚未設定 Google 登入。'],
    ['changed', '登入狀態已變更，請確認目前使用的帳號。'],
    ['logout-failed', '目前無法登出，請稍後再試。'],
    ['chatgpt-unavailable', '這個網址尚未啟用 ChatGPT 登入。'],
    ['chatgpt-cancelled', '已取消 ChatGPT 登入。'],
    ['chatgpt-failed', 'ChatGPT 登入失敗，請重新登入。'],
  ])
  const result = url.searchParams.get('auth')
  if (result !== null) {
    authNotice.value = notices.get(result) ?? ''
    url.searchParams.delete('auth')
    window.history.replaceState(window.history.state, '', url)
  }
  const linked = url.searchParams.get('teamflow')
  if (linked !== null) {
    if (linked === 'linked') {
      teamSource.value = 'teamflow'
      teamMode.value = true
    } else if (linked === 'cancelled') authNotice.value = '已取消 TeamFlow 帳號連結。'
    else if (linked === 'conflict') authNotice.value = '這個 TeamFlow 或 Moru 帳號已經綁定，請使用原本的帳號。'
    else if (linked === 'email-mismatch') authNotice.value = '兩站的登入 Email 不同，請用相同 Email 重新連結。'
    else if (linked === 'email-required') authNotice.value = '請先使用有已驗證 Email 的 Moru 帳號登入。'
    else authNotice.value = 'TeamFlow 帳號連結未完成，請重新開始。'
    url.searchParams.delete('teamflow')
    window.history.replaceState(window.history.state, '', url)
  }
  window.addEventListener('focus', checkSession)
  window.addEventListener('pageshow', checkSession)
  void loadHistory()
})
onUnmounted(() => {
  disposed = true
  stopEmbedPoll?.()
  window.removeEventListener('focus', checkSession)
  window.removeEventListener('pageshow', checkSession)
  window.clearTimeout(brandPetTimer)
  window.clearTimeout(replyMoodTimer)
  window.clearTimeout(reactionTimer)
})
</script>

<template>
  <div class="workspace" :class="{ 'workspace-account': session?.account, 'sidebar-collapsed': sidebarCollapsed }"
    @keydown.esc="!session?.account && sidebarOpen && hideSidebar()">
    <div v-if="!session?.account && sidebarOpen" class="sidebar-overlay" aria-hidden="true" @click="hideSidebar"></div>
    <aside id="chat-sidebar" class="sidebar" :class="{ 'sidebar-open': sidebarOpen }">
      <div class="brand">
        <button type="button" class="brand-mark-button" aria-label="摸摸 MORU" title="點我互動" @click="petBrandMoru">
          <MoruPortrait class="brand-mark" :mood="brandPetted ? 'petted' : liveMood" />
        </button>
        <div class="brand-copy"><strong>MORU<span>.</span></strong><span>AI 聊天工作空間</span></div>
        <button v-if="!session?.account" ref="sidebarDismiss" class="icon-button sidebar-dismiss" type="button" aria-label="關閉側欄"
          @click="hideSidebar"><X :size="21" aria-hidden="true" /></button>
      </div>

      <button type="button" class="new-chat" :disabled="sending || teamSending" @click="newChat">
        <Plus :size="19" aria-hidden="true" /> 新對話
      </button>
      <button v-if="session?.account" type="button" class="teams-nav" :disabled="sending || teamSending" @click="showTeams">
        <Users :size="18" aria-hidden="true" /> {{ teamMode ? '切換為個人' : '切換為團隊' }}
      </button>

      <div v-show="teamMode && session?.account" id="team-sidebar-content" class="team-sidebar-content"></div>
      <section v-if="!teamMode || !session?.account" class="history" aria-label="對話紀錄">
        <h2>對話紀錄</h2>
        <p v-if="listLoading" class="history-empty">正在載入…</p>
        <button v-else-if="listError" type="button" class="history-retry" @click="loadHistory">載入失敗，點此重試</button>
        <div v-else-if="!conversations.length && !nextHistory" class="history-empty">
          <MessageSquare :size="16" aria-hidden="true" /> 尚無對話紀錄
        </div>
        <ul v-else class="history-list">
          <li v-for="item in conversations" :key="item.id" :class="{ active: current?.id === item.id }">
            <button type="button" class="history-item" :aria-current="current?.id === item.id ? 'true' : undefined"
              :disabled="sending" :title="item.title" @click="openChat(item)">
              <MessageSquare :size="16" aria-hidden="true" /><span>{{ item.title }}</span>
            </button>
            <button class="icon-button delete-button" type="button" :aria-label="`刪除對話：${item.title}`"
              :disabled="sending || pageLoading" @click="askDelete(item)"><Trash2 :size="15" aria-hidden="true" /></button>
          </li>
          <li v-if="nextHistory">
            <button type="button" class="history-item" :disabled="loadingMoreHistory" @click="loadMoreHistory">
              {{ loadingMoreHistory ? '正在載入…' : historyPageError ? '載入失敗，點此重試' : '載入較早對話' }}
            </button>
          </li>
        </ul>
      </section>

      <div class="sidebar-footer">
        <div v-if="session?.account" class="account-row">
          <span class="account-icon"><UserRound :size="18" aria-hidden="true" /></span>
          <span class="account-copy">
            <strong :title="session.account.name">{{ session.account.name }}</strong>
            <small :title="session.account.email ?? undefined">{{ session.account.email ?? (session.account.provider === 'chatgpt' ? 'ChatGPT 帳號' : 'Google 帳號') }}</small>
          </span>
          <form action="/api/auth/logout" method="post" @submit="handleLogout">
            <input type="hidden" name="scope" :value="session.scope" />
            <button class="icon-button" type="submit" aria-label="登出" title="登出" :disabled="sending || teamSending || loggingOut"><LogOut :size="17" aria-hidden="true" /></button>
          </form>
        </div>
        <div v-else class="guest-section">
          <a v-if="session?.googleEnabled && embedded && googleEmbedAttempt" :href="googleEmbedAttempt.url"
            target="_blank" rel="noopener noreferrer" class="sign-in-link"
            :aria-disabled="googleAuthorizing" @click="signInFromEmbed">
            <img :src="googleMark" alt="" width="18" height="18" />
            {{ googleAuthorizing ? '等待 Google 授權…' : '使用 Google 登入' }}
          </a>
          <a v-else-if="session?.googleEnabled && embedded" href="/api/auth/google" target="_blank" rel="noopener noreferrer" class="sign-in-link">
            <img :src="googleMark" alt="" width="18" height="18" /> 在新分頁使用 Google 登入
          </a>
          <a v-else-if="session?.googleEnabled && !embedded" href="/api/auth/google" class="sign-in-link">
            <img :src="googleMark" alt="" width="18" height="18" /> 使用 Google 登入
          </a>
          <button v-else-if="session && !session.localTestEnabled" class="sign-in-link" type="button" disabled :aria-describedby="session.googleEnabled ? undefined : 'google-login-status'">
            <img :src="googleMark" alt="" width="18" height="18" /> 使用 Google 登入
          </button>
          <a v-if="session?.chatGPTEnabled" href="/api/auth/openai" :target="embedded ? '_blank' : undefined"
            :rel="embedded ? 'noopener noreferrer' : undefined" class="sign-in-link" data-oai-siwc-button>
            <img :src="chatGPTMark" alt="" width="18" height="18" /> 使用 ChatGPT 登入
          </a>
          <form v-if="session?.localTestEnabled" action="/api/auth/local-test" method="post" class="local-test-login">
            <label for="local-test-account">本機測試帳號</label>
            <select id="local-test-account" name="account">
              <option value="a">測試帳號 A</option>
              <option value="b">測試帳號 B</option>
            </select>
            <button type="submit" class="sign-in-link"><UserRound :size="17" aria-hidden="true" /> 本機測試登入</button>
          </form>
          <p v-if="session && !session.googleEnabled && !session.localTestEnabled" id="google-login-status">此網址尚未設定 Google 登入。</p>
          <p v-else-if="session">訪客紀錄只能從這個瀏覽器查看</p>
        </div>
      </div>
    </aside>

    <main class="main" data-image-drop-area>
      <header class="topbar">
        <div class="thread-title">
          <button v-if="!session?.account" ref="sidebarToggle" class="icon-button menu-toggle" type="button" aria-label="開啟側欄"
            aria-controls="chat-sidebar" :aria-expanded="sidebarOpen" @click="showSidebar"><Menu :size="22" aria-hidden="true" /></button>
          <button class="icon-button sidebar-collapse-toggle" type="button" aria-controls="chat-sidebar"
            :aria-expanded="!sidebarCollapsed" :aria-label="sidebarCollapsed ? '展開側欄' : '收合側欄'"
            :title="sidebarCollapsed ? '展開側欄' : '收合側欄'" @click="sidebarCollapsed = !sidebarCollapsed">
            <PanelLeftOpen v-if="sidebarCollapsed" :size="19" aria-hidden="true" />
            <PanelLeftClose v-else :size="19" aria-hidden="true" />
          </button>
          <span class="thread-icon"><MessageSquare :size="17" aria-hidden="true" /></span>
          <span :title="teamMode && session?.account ? undefined : current?.title">{{ teamMode && session?.account ? '團隊工作區' : current?.title ?? '新對話' }}</span>
        </div>
        <div class="topbar-actions">
          <a v-if="session && !session.account && session.googleEnabled && embedded && googleEmbedAttempt"
            :href="googleEmbedAttempt.url" target="_blank" rel="noopener noreferrer" class="topbar-google-btn"
            aria-label="使用 Google 登入" title="使用 Google 登入"
            :aria-disabled="googleAuthorizing" @click="signInFromEmbed">
            <img :src="googleMark" alt="" width="15" height="15" />
            <span>{{ googleAuthorizing ? '授權中…' : 'Google 登入' }}</span>
          </a>
          <a v-else-if="session && !session.account && session.googleEnabled"
            href="/api/auth/google" :target="embedded ? '_blank' : undefined"
            :rel="embedded ? 'noopener noreferrer' : undefined" class="topbar-google-btn"
            aria-label="使用 Google 登入" title="使用 Google 登入">
            <img :src="googleMark" alt="" width="15" height="15" />
            <span>Google 登入</span>
          </a>
          <span class="key-status" :class="{ connected: hasActiveKey }" role="status"
            :title="hasActiveKey ? providers[activeProvider].label : 'AI 服務尚未就緒'"
            :aria-label="hasActiveKey ? 'AI 已就緒' : 'AI 服務未就緒'">
            <span class="status-dot" aria-hidden="true"></span>
            <span class="key-status-text">{{ hasActiveKey ? 'AI 已就緒' : 'AI 服務未就緒' }}</span>
          </span>
          <button type="button" class="icon-button theme-toggle" :aria-label="themeButtonLabel" :title="themeButtonLabel" @click="toggleTheme">
            <Sun v-if="darkTheme" :size="18" aria-hidden="true" />
            <Moon v-else :size="18" aria-hidden="true" />
          </button>
          <button type="button" class="icon-button" aria-label="設定" title="設定" @click="generalSettings?.open()">
            <Settings :size="19" aria-hidden="true" />
          </button>
        </div>
      </header>

      <TeamWorkspace v-if="teamMode && session?.account" v-model:model="selectedModel" v-model:team-source="teamSource" :scope="session.scope"
        :catalog="catalog" :provider="activeProvider" :configured-providers="configuredProviders"
        @refresh-models="refreshModels" @model-unavailable="removeUnavailableGeminiModel"
        @sending-change="teamSending = $event" @replied="celebrateReply" />
      <template v-else>
      <div ref="scrollArea" class="scroll-area" :class="{ 'welcome-scroll': isWelcome }">
        <section v-if="isWelcome" class="welcome" aria-labelledby="welcome-title">
          <MoruCompanion mode="hero" :listening="draft.trim().length > 0" :thinking="sending && !pendingGeneration"
            :generating="sending && pendingGeneration" :replied="justReplied" :has-error="Boolean(error)"
            :has-ai-ready="hasAnyKey" :user-name="session?.account?.name"
            @prompt="choosePrompt" @react="onCompanionReact" />
          <h1 id="welcome-title">今天想<span>聊些什麼？</span></h1>
          <p>和 MORU 一起發想、寫作、解題，或探索新的想法。</p>
          <div class="suggestions" aria-label="對話靈感">
            <button v-for="item in suggestions" :key="item.label" class="suggestion"
              type="button" @click="choosePrompt(item.prompt)">
              <span class="suggestion-icon" :class="item.color"><component :is="item.icon" :size="19" :stroke-width="1.8" aria-hidden="true" /></span>
              <span class="suggestion-copy"><strong>{{ item.label }}</strong><small>{{ item.description }}</small></span>
            </button>
          </div>
        </section>
        <div v-else-if="pageLoading" class="loading-page" role="status"><LoaderCircle class="spin" :size="23" /> 正在載入對話…</div>
        <template v-else>
          <MoruCompanion mode="dock" :listening="draft.trim().length > 0" :thinking="sending && !pendingGeneration"
            :generating="sending && pendingGeneration" :replied="justReplied" :has-error="Boolean(error)"
            :has-ai-ready="hasAnyKey" :user-name="session?.account?.name" @react="onCompanionReact" />
          <section class="messages" aria-label="聊天訊息" aria-live="polite">
            <button v-if="current && current.before !== null" type="button" class="plain-button" :disabled="olderLoading || sending" @click="loadOlder">
              {{ olderLoading ? '正在載入…' : '載入較早訊息' }}
            </button>
            <article v-for="(item, index) in current?.messages ?? []" :key="item.id" class="message" :class="`message-${item.role}`">
              <MoruPortrait v-if="item.role === 'assistant'" class="message-avatar"
                :mood="justReplied && index === (current?.messages.length ?? 0) - 1 ? 'happy' : undefined" />
              <div class="message-body">
                <div v-if="item.role === 'assistant'" class="message-name">MORU</div>
                <ChatMarkdown v-if="item.role === 'assistant'" :content="item.content" @action="handleOpenUIAction" />
                <div v-else class="user-bubble">{{ item.content }}</div>
                <ChatPicture v-if="item.image" :image="item.image" :alt="item.role === 'assistant' ? 'MORU 生成的圖片' : '上傳的圖片'" />
                <button v-if="item.role === 'assistant'" class="icon-button copy-button" type="button"
                  :aria-label="copied === item.id ? '已複製' : '複製回覆'" @click="copyMessage(item.id, item.content)">
                  <Check v-if="copied === item.id" :size="16" aria-hidden="true" /><Copy v-else :size="16" aria-hidden="true" />
                </button>
              </div>
            </article>
            <template v-if="pendingMessage">
              <article class="message message-user"><div class="message-body">
                <div class="user-bubble">{{ pendingMessage }}</div>
                <ChatPicture v-if="pendingImage" :preview="pendingImage" alt="上傳的圖片" />
              </div></article>
              <article class="message message-assistant">
                <MoruPortrait class="message-avatar" :mood="pendingGeneration ? 'generating' : 'thinking'" />
                <div class="message-body"><div class="message-name">MORU</div><div class="thinking"><LoaderCircle class="spin" :size="16" /> {{ pendingGeneration ? '正在生成圖片…' : '正在思考…' }}</div></div>
              </article>
            </template>
          </section>
        </template>
      </div>

      <footer class="composer-area">
        <p v-if="authNotice" class="error-banner" role="status"><CircleAlert :size="17" aria-hidden="true" /> {{ authNotice }}
          <button class="icon-button" type="button" aria-label="關閉登入提示" @click="authNotice = ''"><X :size="16" /></button>
        </p>
        <p v-if="error" class="error-banner" role="alert"><CircleAlert :size="17" aria-hidden="true" /> {{ error }}
          <button class="icon-button" type="button" aria-label="關閉錯誤提示" @click="error = ''"><X :size="16" /></button>
        </p>
        <form class="composer" @submit.prevent="sendMessage">
          <div v-if="draftImage" class="composer-image-preview">
            <ChatPicture :preview="draftImage" alt="圖片預覽" />
            <button type="button" class="icon-button" aria-label="移除圖片" @click="draftImage = ''"><X :size="16" aria-hidden="true" /></button>
          </div>
          <textarea ref="composer" v-model="draft" rows="1" :maxlength="maxMessageLength" aria-label="輸入訊息"
            :placeholder="generateImage ? '描述要生成的圖片…' : '輸入你的訊息…'" @keydown="onComposerKey"></textarea>
          <div class="composer-tools">
            <ImageModelPicker v-if="generateImage" v-model="imageProvider" :configured="configuredProviders" :disabled="sending || pageLoading"
              @update:model-value="error = ''" />
            <ModelPicker v-else v-model="selectedModel" :catalog="catalog" :has-key="hasAnyKey" :disabled="sending || pageLoading"
              label="選擇模型" @refresh="refreshModels" @update:model-value="error = ''" />
            <div class="send-tools">
              <span class="keyboard-hint"><kbd>Enter</kbd> 送出</span>
              <ImageComposer :key="current?.id ?? 'new'" v-model:image="draftImage" v-model:generate="generateImage" v-model:processing="readingImage"
                :disabled="sending || pageLoading" @error="error = $event" />
              <button class="send-button" type="submit" aria-label="送出訊息"
                :disabled="!canSendDraft || sending || pageLoading || listLoading">
                <LoaderCircle v-if="sending" class="spin" :size="17" aria-hidden="true" />
                <Send v-else :size="17" aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>
        <p class="composer-note">AI 可能出錯，重要資訊請自行確認。</p>
      </footer>
      </template>
    </main>
  </div>

  <GeneralSettings ref="generalSettings" v-model="preferences" :scope="session?.account ? session.scope : undefined"
    @unlinked="teamFlowUnlinked" />

  <dialog ref="deleteDialog" class="dialog" aria-labelledby="delete-title" @cancel.prevent="!deleting && deleteDialog?.close()">
    <form class="dialog-content" @submit.prevent="deleteChat">
      <h2 id="delete-title">刪除這筆對話？</h2>
      <p>「{{ deleteTarget?.title }}」及其中的訊息將永久刪除。</p>
      <p v-if="deleteError" class="dialog-error" role="alert">{{ deleteError }}</p>
      <div class="dialog-actions">
        <button class="plain-button" type="button" :disabled="deleting" @click="deleteDialog?.close()">取消</button>
        <button class="danger-button" type="submit" :disabled="deleting">{{ deleting ? '刪除中…' : '刪除對話' }}</button>
      </div>
    </form>
  </dialog>
</template>
