<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import ChatMarkdown from './ChatMarkdown.vue'
import { AtSign, Copy, MessageSquare, Plus, Send, Sparkles, Users, X } from '@lucide/vue'
import { imageModels, maxMessageLength, modelUnavailableCode, providers, type Model, type ModelCatalog, type Provider } from '../shared/chat'
import { findTeamMentions, teamMentionOptions, type MemberMessage, type Team, type TeamChannel, type TeamSnapshot, type TeamTurn, type TeamWorkspaceData } from '../shared/teams'
import type { TeamFlowGradeResult, TeamFlowProjects } from '../shared/teamflow'
import { accountApi, ChatError } from './api'
import ModelPicker from './ModelPicker.vue'
import ChatPicture from './ChatPicture.vue'
import ImageComposer from './ImageComposer.vue'
import ImageModelPicker from './ImageModelPicker.vue'
import MoruCompanion from './MoruCompanion.vue'
import MoruPortrait from './MoruPortrait.vue'
import TeamAvatar from './TeamAvatar.vue'
import TeamMessage from './TeamMessage.vue'

const props = defineProps<{
  scope: string
  catalog: ModelCatalog
  provider: Provider
  configuredProviders: Provider[]
}>()
const emit = defineEmits<{
  refreshModels: []
  modelUnavailable: [model: Model]
  sendingChange: [sending: boolean]
  replied: []
}>()

const teams = ref<Team[]>([])
const teamSource = defineModel<'local' | 'teamflow'>('teamSource', { required: true })
const lastLocalTeam = ref('')
const switchingSource = ref(false)
const teamFlow = ref<TeamFlowProjects>()
const projectError = ref('')
const projectsLoading = ref(false)
const projectAction = ref(false)
const projectSelection = ref<{ projectId: string; teamId: string }>()
const projectTeamId = computed(() => projectSelection.value?.teamId ?? '')
const embedded = window.top !== window
const teamId = ref('')
const conversationId = ref('')
const team = ref<TeamSnapshot>()
const currentProject = computed(() => {
  const selection = projectSelection.value
  const activeTeam = team.value?.team
  if (!selection || teamId.value !== selection.teamId || activeTeam?.id !== selection.teamId) return
  return { id: selection.projectId, name: activeTeam.name }
})
const teamLoading = ref(false)
const refreshing = ref(false)
const loadedChannel = ref<TeamChannel>()
const olderLoading = ref(false)
const historyReady = computed(() => loadedChannel.value === channel.value && team.value?.conversationId === conversationId.value)
const connection = ref<'connecting' | 'live' | 'retrying' | 'ended'>('connecting')
const workspaceError = ref('')
const channel = ref<TeamChannel>('ai')
const gradeTarget = computed(() => `${teamId.value}:${conversationId.value}:${channel.value}`)
const grading = ref(false)
const gradeNotice = ref<{ target: string; message: string; error?: boolean }>()
const sendErrors = ref<Record<TeamChannel, string>>({ ai: '', members: '' })
const sendError = computed(() => sendErrors.value[channel.value])
const invite = ref('')
const copied = ref(false)
const creatingInvite = ref(false)
const model = defineModel<Model>('model', { required: true })
const drafts = ref<Record<TeamChannel, string>>({ ai: '', members: '' })
const draftImage = ref('')
const pendingQuestionImage = ref('')
const generateImage = ref(false)
const imageProvider = ref<Provider>(props.provider)
watch(generateImage, enabled => {
  if (enabled) imageProvider.value = props.configuredProviders.includes(props.provider) ? props.provider
    : props.configuredProviders[0] ?? props.provider
})
const readingImage = ref(false)
const draft = computed({
  get: () => drafts.value[channel.value],
  set: (value: string) => { drafts.value[channel.value] = value },
})
const busy = ref<Record<TeamChannel, boolean>>({ ai: false, members: false })
const sending = computed(() => busy.value.ai || busy.value.members)
const pendingGenerating = ref(false)
const teamReplied = ref(false)
let teamReplyTimer: number | undefined
const viewerName = computed(() => team.value?.members.find(member => member.id === team.value?.viewerId)?.name ?? null)
watch(() => busy.value.ai, active => emit('sendingChange', active))
const channelSending = computed(() => busy.value[channel.value])
const canSendDraft = computed(() => channel.value === 'members'
  ? Boolean(draft.value.trim())
  : Boolean(draft.value.trim() || (draftImage.value && !generateImage.value)) && !readingImage.value)
const textarea = ref<HTMLTextAreaElement>()
const mentionRange = ref<{ start: number; end: number; query: string }>()
const highlighted = ref(0)
const mentionChoices = computed(() => {
  const range = mentionRange.value
  if (!range) return []
  const query = range.query.toLowerCase()
  return teamMentionOptions(team.value?.members ?? []).filter(member =>
    member.label.toLowerCase().includes(query)).slice(0, 8)
})
const selectedConversation = computed(() => team.value?.conversations.find(item => item.id === conversationId.value))
const pendingTurn = ref<TeamTurn>()
const pendingMemberMessage = ref<MemberMessage>()
const visibleTurns = computed(() => withPending(team.value?.turns ?? [], pendingTurn.value))
const visibleMemberMessages = computed(() => withPending(team.value?.memberMessages ?? [], pendingMemberMessage.value))

function withPending<T extends { id: string }>(messages: T[], pending: T | undefined) {
  return pending && !messages.some(message => message.id === pending.id) ? [...messages, pending] : messages
}
const action = ref<'create' | 'join' | 'conversation'>('create')
const actionText = ref('')
const actionError = ref('')
const actionBusy = ref(false)
const sourceBusy = computed(() => sending.value || switchingSource.value || projectAction.value ||
  teamLoading.value || projectsLoading.value || actionBusy.value)
const actionDialog = ref<HTMLDialogElement>()
const messageArea = ref<HTMLElement>()
const actionCopy = {
  create: { title: '建立團隊', field: '團隊名稱', maxLength: 60 },
  join: { title: '加入團隊', field: '邀請碼', maxLength: 24 },
  conversation: { title: '新增團隊對話', field: '對話名稱', maxLength: 80 },
}

let syncRequest: AbortController | undefined
let syncTimer: number | undefined
let requestNumber = 0
let viewVersion = 0
let disposed = false
const retries: Partial<Record<TeamChannel, { id: string; content: string; model: Model; conversation: string; image?: string }>> = {}

function teamApi<T>(query: Record<string, string> = {}, body?: object, key?: string) {
  const search = new URLSearchParams(query)
  return accountApi<T>(`/api/teams?${search}`, props.scope, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify(body),
  })
}

function errorMessage(cause: unknown) {
  return cause instanceof ChatError ? cause.message : '暫時無法完成，請稍後再試。'
}

async function loadTeamFlowProjects() {
  if (projectsLoading.value) return
  projectsLoading.value = true
  projectError.value = ''
  try {
    teamFlow.value = await teamApi<TeamFlowProjects>({ action: 'teamflow-projects' })
  } catch (error) {
    teamFlow.value = undefined
    projectError.value = errorMessage(error)
  } finally {
    projectsLoading.value = false
  }
}

async function linkTeamFlow() {
  if (projectAction.value || sending.value) return
  projectAction.value = true
  projectError.value = ''
  try {
    const { redirectUrl } = await teamApi<{ redirectUrl: string }>({ action: 'teamflow-link' }, {})
    window.location.assign(redirectUrl)
  } catch (error) {
    projectError.value = errorMessage(error)
    projectAction.value = false
  }
}

async function openProject(projectId: string) {
  if (projectAction.value || sending.value) return
  projectAction.value = true
  projectError.value = ''
  try {
    const { teamId: target } = await teamApi<{ teamId: string }>({ action: 'teamflow-open' }, { projectId })
    if (disposed) return
    projectSelection.value = { projectId, teamId: target }
    await selectTeam(target)
  } catch (error) {
    projectError.value = errorMessage(error)
    if (error instanceof ChatError && error.code === 'TEAMFLOW_ACCESS_DENIED') {
      teamFlow.value = teamFlow.value && { ...teamFlow.value, projects: teamFlow.value.projects.filter(project => project.id !== projectId) }
    }
  } finally {
    projectAction.value = false
  }
}

async function switchTeamSource(source: 'local' | 'teamflow') {
  if (teamSource.value === source || sourceBusy.value) return
  switchingSource.value = true
  clearTeamView()
  workspaceError.value = ''
  teamSource.value = source
  try {
    if (source === 'local') {
      await loadTeams(true)
    } else {
      await loadTeamFlowProjects()
      const previous = projectSelection.value?.projectId
      if (previous && teamFlow.value?.projects.some(project => project.id === previous)) await openProject(previous)
    }
  } finally {
    switchingSource.value = false
  }
}

async function submitTeamFlowGrade() {
  if (grading.value || sending.value || !historyReady.value || !conversationId.value || teamId.value !== projectTeamId.value) return
  const target = gradeTarget.value
  grading.value = true
  gradeNotice.value = { target, message: 'TeamFlow 正在評分…' }
  try {
    const grade = await teamApi<TeamFlowGradeResult>({ team: teamId.value, action: 'teamflow-grade' }, {
      conversationId: conversationId.value, channel: channel.value,
    })
    const result = grade.status === 'scored' ? `${grade.score} / ${grade.maxScore}` : '證據不足'
    gradeNotice.value = { target, message: `${result}，已存入 TeamFlow 的專題評分紀錄。` }
  } catch (error) {
    gradeNotice.value = { target, message: errorMessage(error), error: true }
    if (target === gradeTarget.value && error instanceof ChatError && error.code === 'TEAMFLOW_ACCESS_DENIED') {
      closeProjectConversation(error.message)
    }
  } finally {
    grading.value = false
  }
}

function clearTeamView() {
  stopSync()
  requestNumber++
  teamId.value = ''
  conversationId.value = ''
  team.value = undefined
  refreshing.value = false
  invite.value = ''
  copied.value = false
  resetConversation()
}

function closeProjectConversation(message: string) {
  if (!projectTeamId.value || teamId.value !== projectTeamId.value) return
  clearTeamView()
  projectSelection.value = undefined
  workspaceError.value = message
  void loadTeamFlowProjects()
}

async function loadTeams(initial = false) {
  teamLoading.value = true
  try {
    if (initial) {
      const result = await teamApi<TeamWorkspaceData>({ workspace: '1', ...(lastLocalTeam.value ? { preferred: lastLocalTeam.value } : {}) })
      if (disposed) return
      teams.value = result.teams
      if (result.snapshot) {
        teamId.value = result.snapshot.team.id
        lastLocalTeam.value = teamId.value
        applySnapshot(result.snapshot)
        scrollToLatest()
        connect()
      }
    } else {
      teams.value = (await teamApi<{ teams: Team[] }>()).teams
    }
    workspaceError.value = ''
  } catch (error) {
    workspaceError.value = errorMessage(error)
  } finally {
    teamLoading.value = false
  }
}

function scrollToLatest() {
  void nextTick(() => {
    if (messageArea.value) messageArea.value.scrollTop = messageArea.value.scrollHeight
  })
}

function mergeHistory<T extends { id: string }>(previous: T[], latest: T[]) {
  return [...new Map([...previous, ...latest].map(message => [message.id, message])).values()]
}

function applySnapshot(result: TeamSnapshot) {
  const previous = team.value
  if (previous?.conversationId === result.conversationId && loadedChannel.value === channel.value) {
    const previousPage = channel.value === 'ai' ? previous.turns : previous.memberMessages
    const latest = new Set((channel.value === 'ai' ? result.turns : result.memberMessages).map(message => message.id))
    if (previousPage.some(message => latest.has(message.id))) {
      result = {
        ...result, before: previous.before,
        turns: mergeHistory(previous.turns, result.turns),
        memberMessages: mergeHistory(previous.memberMessages, result.memberMessages),
      }
    }
  }
  conversationId.value = result.conversationId ?? ''
  loadedChannel.value = channel.value
  team.value = result
  if (result.turns.some(turn => turn.id === pendingTurn.value?.id)) {
    pendingTurn.value = undefined
    pendingQuestionImage.value = ''
  }
  if (result.memberMessages.some(message => message.id === pendingMemberMessage.value?.id)) pendingMemberMessage.value = undefined
}

let activeRefresh: { view: number; revision: number; repeat: boolean; promise: Promise<void> } | undefined

function refreshTeam(revision = -1, afterWrite = false): Promise<void> {
  if (activeRefresh?.view === viewVersion) {
    activeRefresh.revision = Math.max(activeRefresh.revision, revision)
    activeRefresh.repeat ||= afterWrite
    return activeRefresh.promise
  }
  const refresh = { view: viewVersion, revision, repeat: false, promise: Promise.resolve() }
  activeRefresh = refresh
  refresh.promise = (async () => {
    try {
      do {
        refresh.repeat = false
        refresh.revision = -1
        await fetchTeamSnapshot()
      } while (refresh.view === viewVersion && (refresh.repeat || refresh.revision > (team.value?.revision ?? -1)))
    } finally {
      if (activeRefresh === refresh) activeRefresh = undefined
    }
  })()
  return refresh.promise
}

async function fetchTeamSnapshot() {
  if (!teamId.value) return
  const request = ++requestNumber
  refreshing.value = true
  const query = { team: teamId.value, channel: channel.value, ...(conversationId.value ? { conversation: conversationId.value } : {}) }
  try {
    const result = await teamApi<TeamSnapshot>(query)
    if (request !== requestNumber) return
    const area = messageArea.value
    const nearBottom = !area || area.scrollHeight - area.scrollTop - area.clientHeight < 125
    applySnapshot(result)
    workspaceError.value = ''
    if (nearBottom) scrollToLatest()
  } catch (error) {
    if (request === requestNumber) {
      workspaceError.value = errorMessage(error)
      if (error instanceof ChatError && error.code === 'TEAMFLOW_ACCESS_DENIED') closeProjectConversation(error.message)
    }
  } finally {
    if (request === requestNumber) refreshing.value = false
  }
}

async function loadOlderMessages() {
  const before = team.value?.before
  if (!before || olderLoading.value || !historyReady.value) return
  const view = viewVersion
  olderLoading.value = true
  try {
    const result = await teamApi<TeamSnapshot>({
      team: teamId.value, conversation: conversationId.value, channel: channel.value, before: String(before),
    })
    const current = team.value
    if (view !== viewVersion || !current || current.before !== before) return
    const area = messageArea.value
    const oldHeight = area?.scrollHeight ?? 0
    const oldTop = area?.scrollTop ?? 0
    team.value = {
      ...current, before: result.before,
      turns: mergeHistory(result.turns, current.turns),
      memberMessages: mergeHistory(result.memberMessages, current.memberMessages),
    }
    await nextTick()
    if (area && view === viewVersion) area.scrollTop = oldTop + area.scrollHeight - oldHeight
  } catch (error) {
    if (view === viewVersion) {
      workspaceError.value = errorMessage(error)
      if (error instanceof ChatError && error.code === 'TEAMFLOW_ACCESS_DENIED') closeProjectConversation(error.message)
    }
  } finally {
    if (view === viewVersion) olderLoading.value = false
  }
}

function stopSync() {
  window.clearTimeout(syncTimer)
  syncRequest?.abort()
  syncRequest = undefined
}

function connect(immediate = false) {
  stopSync()
  if (disposed || document.hidden || !navigator.onLine || !team.value) return
  const target = teamId.value
  const controller = new AbortController()
  syncRequest = controller
  let delay = 4000
  let lastPendingCheck = performance.now()
  connection.value = 'live'

  async function check() {
    if (controller.signal.aborted || target !== teamId.value) return
    const since = team.value?.revision ?? -1
    const params = new URLSearchParams({ team: target, since: String(since) })
    try {
      const result = await accountApi<{ revision: number } | undefined>(`/api/team-events?${params}`, props.scope, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      })
      if (controller.signal.aborted) return
      const pending = team.value?.turns.filter(turn => turn.status === 'pending') ?? []
      // The server can expire a pending turn without incrementing the revision.
      const checkPending = pending.length > 0 && performance.now() - lastPendingCheck >= 30_000
      if ((result && result.revision !== team.value?.revision) || checkPending) {
        await refreshTeam(result?.revision)
        if (controller.signal.aborted) return
        lastPendingCheck = performance.now()
      }
      connection.value = 'live'
      // TeamFlow also uses this check to detect external membership revocation.
      const idleLimit = target === projectTeamId.value ? 5000 : 30_000
      delay = result || pending.length ? 4000 : Math.min(idleLimit, delay * 2)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof ChatError && [401, 403, 404].includes(error.status)) {
        if (target === projectTeamId.value) closeProjectConversation(error.message)
        else clearTeamView()
        workspaceError.value = error.message
        connection.value = 'ended'
        return
      }
      connection.value = 'retrying'
      delay = Math.min(30_000, delay * 2)
    }
    if (!controller.signal.aborted) syncTimer = window.setTimeout(check, delay)
  }
  syncTimer = window.setTimeout(check, immediate ? 0 : delay)
}

function syncVisibility() {
  if (!navigator.onLine) connection.value = 'retrying'
  connect(true)
}

async function selectTeam(id: string, newInvite = '') {
  if (sending.value || !id || disposed) return
  clearTeamView()
  teamId.value = id
  invite.value = newInvite
  await refreshTeam()
  if (teamId.value === id && team.value) {
    if (teamSource.value === 'local') lastLocalTeam.value = id
    connect()
  }
}

async function selectConversation(id: string) {
  if (sending.value || id === conversationId.value) return
  conversationId.value = id
  if (team.value) team.value = { ...team.value, turns: [], memberMessages: [] }
  resetConversation()
  await refreshTeam()
  scrollToLatest()
}

function resetConversation() {
  resetHistoryView()
  pendingTurn.value = undefined
  pendingQuestionImage.value = ''
  draftImage.value = ''
  generateImage.value = false
  pendingMemberMessage.value = undefined
  channel.value = 'ai'
  drafts.value = { ai: '', members: '' }
  sendErrors.value = { ai: '', members: '' }
  delete retries.ai
  delete retries.members
  mentionRange.value = undefined
}

function resetHistoryView() {
  viewVersion++
  olderLoading.value = false
  loadedChannel.value = undefined
}

async function switchChannel(value: TeamChannel) {
  if (channel.value === value) return
  channel.value = value
  resetHistoryView()
  mentionRange.value = undefined
  if (team.value) team.value = { ...team.value, turns: [], memberMessages: [] }
  await refreshTeam()
  scrollToLatest()
}

function openAction(mode: typeof action.value) {
  action.value = mode
  actionText.value = ''
  actionError.value = ''
  actionDialog.value?.showModal()
}

async function submitAction() {
  if (actionBusy.value || !actionText.value.trim()) return
  actionBusy.value = true
  const value = actionText.value.trim()
  try {
    if (action.value === 'conversation') {
      const result = await teamApi<{ conversationId: string }>({ team: teamId.value, action: 'conversation' }, { title: value })
      await selectConversation(result.conversationId)
    } else {
      const result = await teamApi<{ teamId: string; invite?: string }>({ action: action.value },
        action.value === 'create' ? { name: value } : { invite: value })
      await loadTeams()
      await selectTeam(result.teamId, result.invite)
    }
    actionDialog.value?.close()
  } catch (error) {
    actionError.value = errorMessage(error)
  } finally {
    actionBusy.value = false
  }
}

async function renewInvite() {
  if (creatingInvite.value) return
  creatingInvite.value = true
  const target = teamId.value
  try {
    const result = await teamApi<{ invite: string }>({ team: target, action: 'invite' }, {})
    if (target === teamId.value) {
      invite.value = result.invite
      copied.value = false
    }
  } catch (error) {
    if (target === teamId.value) workspaceError.value = errorMessage(error)
  } finally {
    creatingInvite.value = false
  }
}

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(invite.value)
    copied.value = true
  } catch {
    workspaceError.value = '無法存取剪貼簿，可手動選取邀請碼。'
  }
}

function handleOpenUIAction(prompt: string) {
  const trimmed = prompt.trim()
  if (!trimmed || channel.value !== 'ai') return
  drafts.value.ai = trimmed
  generateImage.value = false
  sendErrors.value.ai = ''
  if (!busy.value.ai && selectedConversation.value && props.configuredProviders.length) {
    void send()
  } else {
    void nextTick(() => textarea.value?.focus())
  }
}

async function send() {
  const lane = channel.value
  if (!canSendDraft.value || !selectedConversation.value || busy.value[lane]) return
  const photo = lane === 'ai' ? draftImage.value || undefined : undefined
  const creatingImage = lane === 'ai' && generateImage.value
  const prompt = draft.value.trim()
  const content = prompt || '請描述這張圖片。'
  const provider = creatingImage ? imageProvider.value : props.provider
  if (lane === 'ai' && (creatingImage ? !props.configuredProviders.includes(provider) : !props.configuredProviders.length)) {
    sendErrors.value.ai = creatingImage
      ? `目前尚未開放 ${providers[provider].label} 圖片生成服務。`
      : 'AI 服務尚未就緒，請聯絡管理員設定伺服器金鑰。'
    return
  }
  if (lane === 'ai' && !creatingImage && !props.catalog[props.provider].models.some(item => item.id === model.value)) {
    sendErrors.value.ai = '請等候模型清單載入，或重新整理清單後選擇模型。'
    return
  }
  const target = conversationId.value
  const modelId = creatingImage ? imageModels[provider] : model.value
  const snapshot = team.value
  if (!snapshot) return
  let retry = retries[lane]
  if (!retry || retry.content !== content || (lane === 'ai' && retry.model !== modelId) || retry.conversation !== target || retry.image !== photo) {
    retry = { id: crypto.randomUUID(), content, model: modelId, conversation: target, image: photo }
    retries[lane] = retry
  }
  busy.value[lane] = true
  const sender = {
    id: retry.id,
    memberId: snapshot.viewerId,
    author: snapshot.members.find(member => member.id === snapshot.viewerId)?.name ?? '你',
    mentions: findTeamMentions(content, snapshot.members),
  }
  if (lane === 'ai') {
    pendingGenerating.value = creatingImage
    pendingTurn.value = { ...sender, question: content, model: modelId, answer: null, status: 'pending' }
    pendingQuestionImage.value = photo ?? ''
    draftImage.value = ''
  } else {
    pendingMemberMessage.value = { ...sender, content }
  }
  sendErrors.value[lane] = ''
  draft.value = ''
  mentionRange.value = undefined
  scrollToLatest()
  try {
    const result = await teamApi<{ turnError?: string; turnErrorCode?: string }>({ team: teamId.value, action: lane === 'ai' ? 'send' : 'member-message' }, {
      conversationId: target, turnId: retry.id, content, ...(lane === 'ai' ? { model: modelId, image: photo } : {}),
    })
    delete retries[lane]
    if (lane === 'ai' && result.turnError) {
      if (result.turnErrorCode === modelUnavailableCode) emit('modelUnavailable', modelId)
      if (photo || creatingImage || result.turnErrorCode === modelUnavailableCode) {
        drafts.value.ai ||= prompt
        if (photo) draftImage.value ||= photo
      }
    }
    if (lane === 'ai' && !result.turnError) {
      window.clearTimeout(teamReplyTimer)
      teamReplied.value = true
      teamReplyTimer = window.setTimeout(() => { teamReplied.value = false }, 3500)
      emit('replied')
    }
    sendErrors.value[lane] = result.turnError ?? ''
  } catch (error) {
    if (lane === 'ai' && pendingTurn.value?.id === retry.id) {
      pendingTurn.value = undefined
      pendingQuestionImage.value = ''
      drafts.value.ai ||= prompt
      if (photo) draftImage.value ||= photo
    } else if (lane === 'members' && pendingMemberMessage.value?.id === retry.id) {
      pendingMemberMessage.value = undefined
      drafts.value.members ||= content
    }
    sendErrors.value[lane] = errorMessage(error)
    if (error instanceof ChatError && error.code === 'TEAMFLOW_ACCESS_DENIED') closeProjectConversation(error.message)
  } finally {
    await refreshTeam(-1, true)
    if (conversationId.value === target && team.value) connect()
    if (lane === 'ai') pendingGenerating.value = false
    busy.value[lane] = false
  }
}

function updateMention(event: Event) {
  const field = event.target as HTMLTextAreaElement
  const prefix = field.value.slice(0, field.selectionStart)
  const match = prefix.match(/(?:^|[^A-Za-z0-9_.@+-])@([^@\r\n]{0,100})$/)
  const query = match?.[1]
  if (query === undefined || /\s$/.test(query) || field.selectionStart !== field.selectionEnd) {
    mentionRange.value = undefined
  } else {
    mentionRange.value = { start: prefix.length - query.length - 1, end: prefix.length, query }
  }
  highlighted.value = 0
}

function replaceDraft(start: number, end: number, text: string) {
  const value = draft.value.slice(0, start) + text + draft.value.slice(end)
  if (value.length > maxMessageLength) return
  draft.value = value
  void nextTick(() => {
    const field = textarea.value
    if (!field) return
    field.focus()
    field.setSelectionRange(start + text.length, start + text.length)
  })
}

function startMention() {
  const field = textarea.value
  if (!field) return
  const position = field.selectionStart
  const insertion = /[A-Za-z0-9_.@+-]/.test(draft.value[position - 1] ?? '') ? ' @' : '@'
  if (draft.value.length - (field.selectionEnd - position) + insertion.length > maxMessageLength) return
  replaceDraft(position, field.selectionEnd, insertion)
  mentionRange.value = { start: position + insertion.length - 1, end: position + insertion.length, query: '' }
  highlighted.value = 0
}

function chooseMention(member: { label: string }) {
  const range = mentionRange.value
  if (!range) return
  replaceDraft(range.start, range.end, `@${member.label} `)
  mentionRange.value = undefined
}

function onComposerKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const choices = mentionChoices.value
  if (choices.length) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      highlighted.value = (highlighted.value + step + choices.length) % choices.length
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      mentionRange.value = undefined
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      chooseMention(choices[highlighted.value] ?? choices[0])
      return
    }
  }
  if (event.key === 'Enter' && !event.shiftKey && !window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
    event.preventDefault()
    void send()
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', syncVisibility)
  window.addEventListener('offline', syncVisibility)
  window.addEventListener('online', syncVisibility)
  if (teamSource.value === 'teamflow') void loadTeamFlowProjects()
  else void loadTeams(true)
})
onUnmounted(() => {
  disposed = true
  window.clearTimeout(teamReplyTimer)
  emit('sendingChange', false)
  stopSync()
  document.removeEventListener('visibilitychange', syncVisibility)
  window.removeEventListener('offline', syncVisibility)
  window.removeEventListener('online', syncVisibility)
  requestNumber++
  viewVersion++
  teamId.value = ''
})
</script>

<template>
  <Teleport to="#team-sidebar-content">
    <section class="team-panel" aria-label="團隊管理">
      <div class="team-panel-heading">
        <Users :size="19" aria-hidden="true" />
        <h2>我的團隊</h2>
      </div>
      <div class="team-source-switch" role="group" aria-label="切換團隊類別">
        <button type="button" :aria-pressed="teamSource === 'local'" :disabled="sourceBusy"
          @click="switchTeamSource('local')">一般團隊</button>
        <button type="button" :aria-pressed="teamSource === 'teamflow'" :disabled="sourceBusy"
          @click="switchTeamSource('teamflow')">TeamFlow 專題</button>
      </div>
      <template v-if="teamSource === 'local'">
        <label v-if="teams.length" class="team-field">
          <span class="sr-only">選擇團隊</span>
          <select :value="teamId" :disabled="sourceBusy" @change="selectTeam(($event.target as HTMLSelectElement).value)">
            <option v-if="!teams.some(item => item.id === teamId)" disabled :value="teamId">選擇團隊</option>
            <option v-for="item in teams" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </label>
        <div class="team-actions">
          <button type="button" class="plain-button" :disabled="sourceBusy" @click="openAction('create')">建立團隊</button>
          <button type="button" class="plain-button" :disabled="sourceBusy" @click="openAction('join')">加入團隊</button>
        </div>
        <button v-if="workspaceError && !teams.length" class="plain-button" type="button" :disabled="sourceBusy"
          @click="loadTeams(true)">重新載入</button>
      </template>
      <template v-else>
        <button v-if="teamFlow?.linked || projectError" type="button" class="plain-button"
          :disabled="sourceBusy" @click="loadTeamFlowProjects">重新整理專題</button>
        <p v-if="projectError" class="team-error" role="alert">{{ projectError }}</p>
        <p v-if="projectsLoading" class="team-channel-note" role="status">正在載入專題…</p>
        <template v-else-if="teamFlow?.linked">
          <p v-if="!teamFlow.projects.length" class="team-channel-note">目前沒有可存取的專題。</p>
          <ul v-else class="team-threads" aria-label="TeamFlow 專題">
            <li v-for="project in teamFlow.projects" :key="project.id">
              <button type="button" :aria-current="project.id === currentProject?.id ? 'true' : undefined"
                :disabled="sourceBusy" @click="openProject(project.id)">
                <MessageSquare :size="15" aria-hidden="true" />
                <span>{{ project.name }}{{ project.status === 'archived' ? ' · 已封存' : '' }}{{ project.isLeader ? ' · 組長' : '' }}</span>
              </button>
            </li>
          </ul>
        </template>
        <template v-else-if="teamFlow">
          <a v-if="embedded" class="plain-button" href="/" target="_blank" rel="noopener noreferrer">在新分頁開啟 Moru 以連結 TeamFlow</a>
          <button v-else type="button" class="plain-button" :disabled="sourceBusy" @click="linkTeamFlow">連結 TeamFlow</button>
        </template>
      </template>
      <p v-if="workspaceError" class="team-error" role="alert">{{ workspaceError }}</p>
      <template v-if="team">
        <div class="team-panel-heading team-section-title">
          <h3>團隊對話</h3>
          <button type="button" class="icon-button" aria-label="新增團隊對話" :disabled="sending" @click="openAction('conversation')">
            <Plus :size="18" aria-hidden="true" />
          </button>
        </div>
        <ul class="team-threads">
          <li v-for="item in team.conversations" :key="item.id">
            <button type="button" :aria-current="item.id === conversationId ? 'true' : undefined"
              :disabled="sending" @click="selectConversation(item.id)">
              <MessageSquare :size="15" aria-hidden="true" /> <span>{{ item.title }}</span>
            </button>
          </li>
        </ul>
        <details class="team-members" :open="invite ? true : undefined">
          <summary>{{ teamId === projectTeamId ? '已開啟對話的成員' : '成員' }}（{{ team.members.length }}）</summary>
          <ul>
            <li v-for="member in team.members" :key="member.id">
              <span class="member-name"><TeamAvatar :name="member.name" :member-id="member.id" />{{ member.name }}</span><small v-if="member.isOwner">管理者</small>
            </li>
          </ul>
          <template v-if="team.team.isOwner">
            <div v-if="invite" class="team-invite">
              <label for="invite-code">團隊邀請碼</label>
              <div>
                <input id="invite-code" :value="invite" readonly @focus="($event.target as HTMLInputElement).select()" />
                <button class="icon-button" type="button" :aria-label="copied ? '已複製邀請碼' : '複製邀請碼'" @click="copyInvite">
                  <Copy :size="16" aria-hidden="true" />
                </button>
              </div>
              <small v-if="copied" role="status">已複製邀請碼</small>
            </div>
            <button class="plain-button" type="button" :disabled="creatingInvite" @click="renewInvite">產生新邀請碼</button>
            <small class="invite-note">新邀請碼會讓舊邀請碼失效。</small>
          </template>
        </details>
      </template>
    </section>
  </Teleport>

  <section class="team-workspace" aria-label="團隊工作區">
    <div class="team-content" data-image-drop-area>
        <header class="team-chat-heading" :class="{ 'team-chat-heading-empty': !selectedConversation, 'team-chat-heading-grading': teamId === projectTeamId && selectedConversation }">
          <div class="team-chat-title">
            <div class="team-chat-label">
              <h2 :title="selectedConversation?.title">{{ selectedConversation?.title ?? team?.team.name ?? '我的團隊' }}</h2>
              <p v-if="currentProject" class="team-project-context" :title="currentProject.name">{{ currentProject.name }}</p>
            </div>
            <span v-if="selectedConversation && connection !== 'live'" class="team-sync" role="status">
              {{ connection === 'ended' ? '同步已停止' : connection === 'retrying' ? '重新連線中' : '正在連線' }}
            </span>
          </div>
          <div v-if="selectedConversation" class="team-channels" role="group" aria-label="團隊對話頻道">
            <button type="button" :aria-pressed="channel === 'ai'" @click="switchChannel('ai')"><Sparkles :size="15" /> AI 對話</button>
            <button type="button" :aria-pressed="channel === 'members'" @click="switchChannel('members')"><Users :size="15" /> 組員聊天</button>
          </div>
          <div v-if="selectedConversation && teamId === projectTeamId" class="teamflow-grade-bar">
            <button type="button" class="plain-button" :disabled="grading || sending || !historyReady"
              aria-describedby="teamflow-grade-help" @click="submitTeamFlowGrade">
              {{ grading ? '評分中…' : '送到 TeamFlow 評分' }}
            </button>
            <p id="teamflow-grade-help" class="team-channel-note">
              送出此頻道中你的文字發言{{ channel === 'ai' ? '及 Moru 對這些發言的回答' : '' }}，由 TeamFlow 使用 Gemini 評分。
            </p>
            <p v-if="gradeNotice?.target === gradeTarget" class="teamflow-grade-result"
              :class="{ 'team-error': gradeNotice.error }" :role="gradeNotice.error ? 'alert' : 'status'">{{ gradeNotice.message }}</p>
          </div>
        </header>
      <template v-if="selectedConversation">
        <div ref="messageArea" class="team-messages">
          <MoruCompanion v-if="channel === 'ai'" mode="dock"
            :listening="drafts.ai.trim().length > 0"
            :thinking="busy.ai && !pendingGenerating"
            :generating="busy.ai && pendingGenerating"
            :replied="teamReplied"
            :has-error="Boolean(sendErrors.ai)"
            :has-ai-ready="Boolean(configuredProviders.length)"
            :user-name="viewerName" />
          <div v-if="!historyReady" class="team-history-status">
            <p v-if="refreshing" role="status">正在載入對話…</p>
            <template v-else>
              <p v-if="workspaceError" class="team-error" role="alert">{{ workspaceError }}</p>
              <button class="plain-button" type="button" @click="refreshTeam()">重新載入對話</button>
            </template>
          </div>
          <div v-if="historyReady && team?.before" class="team-history-status">
            <button class="plain-button" type="button" :disabled="olderLoading" @click="loadOlderMessages">
              {{ olderLoading ? '正在載入…' : '載入更早的訊息' }}
            </button>
          </div>
          <template v-if="historyReady && channel === 'ai'">
          <p v-if="!visibleTurns.length" class="team-empty">這段對話還沒有訊息。問第一個問題吧。</p>
          <article v-for="turn in visibleTurns" :key="turn.id" class="team-turn">
            <TeamMessage :author="turn.author" :member-id="turn.memberId" :content="turn.question"
              :mentions="turn.mentions" :viewer-id="team?.viewerId ?? ''">
              <ChatPicture :image="turn.questionImage" :preview="pendingTurn?.id === turn.id ? pendingQuestionImage : undefined" alt="上傳的圖片" />
            </TeamMessage>
            <div class="team-reply">
              <MoruPortrait class="message-avatar"
                :mood="turn.status === 'pending' ? (Object.values(imageModels).some(id => id === turn.model) ? 'generating' : 'thinking') : undefined" />
              <div class="message-body">
                <div class="message-name">MORU <small>{{ turn.model }}</small></div>
                <ChatMarkdown v-if="turn.answer" :content="turn.answer" @action="handleOpenUIAction" />
                <span v-else-if="turn.status === 'failed'" class="team-error">AI 未能回覆這則提問。</span>
                <span v-else class="thinking">{{ Object.values(imageModels).some(id => id === turn.model) ? '正在生成圖片…' : 'AI 正在回覆…' }}</span>
                <ChatPicture v-if="turn.answerImage" :image="turn.answerImage" alt="MORU 生成的圖片" />
              </div>
            </div>
          </article>
          </template>
          <template v-else-if="historyReady">
            <p v-if="!visibleMemberMessages.length" class="team-empty">還沒有組員訊息。</p>
            <article v-for="message in visibleMemberMessages" :key="message.id" class="team-turn team-member-turn">
              <TeamMessage :author="message.author" :member-id="message.memberId" :content="message.content"
                :mentions="message.mentions" :viewer-id="team?.viewerId ?? ''" />
            </article>
          </template>
        </div>
        <footer class="team-composer">
          <p v-if="sendError" class="team-error" role="alert">{{ sendError }}</p>
          <p v-if="channel === 'members'" class="team-channel-note">僅團隊成員可見，訊息不會送給 AI。</p>
          <form class="composer" @submit.prevent="send">
            <div v-if="channel === 'ai' && draftImage" class="composer-image-preview">
              <ChatPicture :preview="draftImage" alt="圖片預覽" />
              <button type="button" class="icon-button" aria-label="移除圖片" @click="draftImage = ''"><X :size="16" aria-hidden="true" /></button>
            </div>
            <div v-if="mentionChoices.length" id="team-mention-options" class="mention-menu" role="listbox" aria-label="提及組員">
              <button v-for="(member, index) in mentionChoices" :id="`mention-${member.id}`" :key="member.id"
                type="button" role="option" :aria-selected="index === highlighted" @pointerdown.prevent @click="chooseMention(member)">
                <TeamAvatar :name="member.name" :member-id="member.id" /><span>{{ member.label }}</span>
              </button>
            </div>
            <textarea :key="channel" ref="textarea" v-model="draft" rows="2" :maxlength="maxMessageLength"
              :aria-label="channel === 'members' ? '輸入組員訊息' : '輸入團隊訊息'"
              :aria-controls="mentionChoices.length ? 'team-mention-options' : undefined"
              :aria-activedescendant="mentionChoices[highlighted] ? `mention-${mentionChoices[highlighted].id}` : undefined"
              :placeholder="channel === 'members' ? '和組員聊聊…' : generateImage ? '描述要生成的圖片…' : '在團隊對話中提問…'"
              @input="updateMention" @click="updateMention" @select="updateMention"
              @blur="mentionRange = undefined" @keydown="onComposerKey"></textarea>
            <div class="composer-tools">
              <ImageModelPicker v-if="channel === 'ai' && generateImage" v-model="imageProvider" :configured="configuredProviders"
                :disabled="sending" @update:model-value="sendErrors.ai = ''" />
              <ModelPicker v-else-if="channel === 'ai'" v-model="model" :catalog="catalog" :has-key="Boolean(configuredProviders.length)" :disabled="sending"
                label="選擇團隊對話模型" @refresh="emit('refreshModels')" @update:model-value="sendErrors.ai = ''" />
              <div class="send-tools team-send-tools">
                <button type="button" class="icon-button" aria-label="提及組員" title="提及組員" @click="startMention"><AtSign :size="17" aria-hidden="true" /></button>
                <ImageComposer v-if="channel === 'ai'" :key="conversationId" v-model:image="draftImage" v-model:generate="generateImage"
                  v-model:processing="readingImage" :disabled="channelSending" @error="sendErrors.ai = $event" />
                <button class="send-button" type="submit" :aria-label="channel === 'members' ? '送出組員訊息' : '送出團隊訊息'"
                  :disabled="channelSending || !canSendDraft"><Send :size="17" aria-hidden="true" /></button>
              </div>
            </div>
          </form>
        </footer>
      </template>
      <div v-else class="team-zero">
        <span class="dialog-icon"><Users :size="22" aria-hidden="true" /></span>
        <h2>{{ team?.team.name ?? (teamSource === 'teamflow' ? 'TeamFlow 專題' : '團隊工作區') }}</h2>
        <p v-if="teamLoading || projectsLoading || projectAction || refreshing">正在載入…</p>
        <p v-else-if="team">新增一段團隊對話，讓成員一起向 AI 提問。</p>
        <p v-else-if="teamSource === 'teamflow' && teamFlow?.projects.length">從側欄選擇專題以開啟對話。</p>
        <p v-else-if="teamSource === 'local'">建立團隊或使用邀請碼加入。</p>
        <button v-if="team" type="button" class="primary-button" @click="openAction('conversation')">新增團隊對話</button>
        <div v-else-if="teamSource === 'local' && !teamLoading && !teams.length" class="team-empty-actions">
          <button type="button" class="primary-button" @click="openAction('create')">建立團隊</button>
          <button type="button" class="plain-button" @click="openAction('join')">加入團隊</button>
        </div>
      </div>
    </div>
  </section>

  <dialog ref="actionDialog" class="dialog" aria-labelledby="team-action-title"
    @cancel.prevent="!actionBusy && actionDialog?.close()">
    <form class="dialog-content" @submit.prevent="submitAction">
      <h2 id="team-action-title">{{ actionCopy[action].title }}</h2>
      <label class="field-label" for="team-action-input">{{ actionCopy[action].field }}</label>
      <input id="team-action-input" v-model="actionText" class="team-action-input" required
        :maxlength="actionCopy[action].maxLength" :disabled="actionBusy" autocomplete="off" autofocus />
      <p v-if="actionError" class="dialog-error" role="alert">{{ actionError }}</p>
      <div class="dialog-actions">
        <button type="button" class="plain-button" :disabled="actionBusy" @click="actionDialog?.close()">取消</button>
        <button type="submit" class="primary-button" :disabled="actionBusy">{{ actionBusy ? '處理中…' : actionCopy[action].title }}</button>
      </div>
    </form>
  </dialog>
</template>
