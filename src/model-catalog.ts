import { ref, watch, type Ref } from 'vue'
import { providerForModel, providers, type ChatSession, type Model, type ModelCatalog, type ModelOption, type Provider } from '../shared/chat'
import { accountApi, ChatError } from './api'

const providerIds = ['openai', 'gemini'] as const

export function useModelCatalog(session: Ref<ChatSession | undefined>, apiKeys: Ref<Record<Provider, string>>, selected: Ref<Model>) {
  const catalog = ref<ModelCatalog>({
    openai: { models: [], loading: false, error: '' },
    gemini: { models: [], loading: false, error: '' },
  })
  const preferredProvider = ref<Provider>('openai')
  const revision = ref({ openai: 0, gemini: 0 })
  const requests: Partial<Record<Provider, AbortController>> = {}
  const unavailableGeminiModels = new Set<Model>()

  function reconcile() {
    const provider = selected.value ? providerForModel(selected.value) : preferredProvider.value
    const preferred = catalog.value[provider]
    if (preferred.models.some(model => model.id === selected.value) || preferred.loading) return
    const alternate = catalog.value[provider === 'openai' ? 'gemini' : 'openai']
    const models = preferred.models.length ? preferred.models : alternate.models
    const economical = models.find(({ id }) => id.endsWith('-flash-lite'))
      ?? models.find(({ id }) => /-(?:mini|nano|flash|hydrogen)$/.test(id))
    selected.value = (economical ?? models[0])?.id ?? ''
  }

  async function refresh(provider: Provider, invalidate = false) {
    if (provider === 'gemini') unavailableGeminiModels.clear()
    requests[provider]?.abort()
    const request = new AbortController()
    requests[provider] = request
    const entry = catalog.value[provider]
    const scope = session.value?.scope
    const key = apiKeys.value[provider]
    if (invalidate) entry.models = []
    entry.error = ''
    entry.loading = Boolean(scope && (key || session.value?.savedKeys.includes(provider)))
    if (!scope || !entry.loading) return
    try {
      const result = await accountApi<{ models: ModelOption[] }>(`/api/models?provider=${provider}`, scope, {
        signal: request.signal,
        headers: key ? { Authorization: `Bearer ${key}` } : undefined,
      })
      if (request.signal.aborted) return
      entry.models = provider === 'gemini'
        ? result.models.filter(model => !unavailableGeminiModels.has(model.id))
        : result.models
      if (!entry.models.length) entry.error = `這把 API Key 尚無可用的 ${providers[provider].label} 文字聊天模型。`
    } catch (cause) {
      if (request.signal.aborted) return
      if (cause instanceof ChatError && [400, 401, 403].includes(cause.status)) entry.models = []
      entry.error = cause instanceof ChatError ? cause.message : '暫時無法取得模型清單。'
    } finally {
      if (!request.signal.aborted) entry.loading = false
    }
  }

  for (const provider of providerIds) {
    watch([
      () => session.value?.scope,
      () => session.value?.savedKeys.includes(provider),
      () => apiKeys.value[provider],
      () => revision.value[provider],
    ], () => { void refresh(provider, true) })
  }
  watch(() => providerIds.map(provider => [catalog.value[provider].models, catalog.value[provider].loading]), reconcile, { flush: 'post' })

  function selectProvider(provider: Provider) {
    preferredProvider.value = provider
    if (selected.value && providerForModel(selected.value) !== provider) selected.value = ''
    revision.value[provider]++
  }

  function refreshModels() {
    for (const provider of providerIds) void refresh(provider)
  }

  function removeUnavailableGeminiModel(model: Model) {
    unavailableGeminiModels.add(model)
    const entry = catalog.value.gemini
    entry.models = entry.models.filter(item => item.id !== model)
    if (!entry.models.length) entry.error = '此 Gemini 專案目前沒有可選模型。可重新整理清單後再試。'
  }

  return { catalog, preferredProvider, reconcile, refreshModels, selectProvider, removeUnavailableGeminiModel }
}
