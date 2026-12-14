<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { Check, ChevronDown, RefreshCw, Sparkles } from '@lucide/vue'
import { providers, type Model, type ModelCatalog } from '../shared/chat'

const props = defineProps<{ catalog: ModelCatalog; hasKey: boolean; disabled: boolean; label: string }>()
const emit = defineEmits<{ refresh: [] }>()
const model = defineModel<Model>({ required: true })
const loading = computed(() => Object.values(props.catalog).some(entry => entry.loading))
const hasModels = computed(() => Object.values(props.catalog).some(entry => entry.models.length))
const selected = computed(() => Object.values(props.catalog).flatMap(entry => entry.models).find(item => item.id === model.value))
const open = ref(false)
const expanded = ref(false)
const trigger = ref<HTMLButtonElement>()
const picker = ref<HTMLElement>()
const panelId = useId()
const groups = computed(() => {
  const patterns = {
    openai: [/-sol$/, /-astra$|^gpt-\d+(?:\.\d+)?$/, /-(?:mini|nano|luna)$/],
    gemini: [/-flash$/, /-pro$/, /-flash-lite$/],
  }
  return (['openai', 'gemini'] as const).map(provider => {
    const models = props.catalog[provider].models
    const stable = models.filter(item => !/-(?:preview|experimental|exp|\d{4}-\d{2}-\d{2})(?:-|$)/.test(item.id))
    const candidates = stable.length ? stable : models
    const picks = patterns[provider].flatMap(pattern => candidates.find(item => pattern.test(item.id)) ?? [])
    const recommended = [...new Set([...picks, ...candidates])].slice(0, 3)
    return { provider, models, recommended }
  })
})
const hasMore = computed(() => groups.value.some(group => group.models.length > group.recommended.length))
const placeholder = computed(() => loading.value ? '正在讀取模型…' : hasModels.value ? '選擇模型' : props.hasKey ? '無可用模型' : '請先設定 API Key')

function close(restoreFocus = false) {
  open.value = false
  expanded.value = false
  if (restoreFocus) void nextTick(() => trigger.value?.focus())
}

function choose(id: Model) {
  model.value = id
  close(true)
}

function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !picker.value?.contains(event.relatedTarget)) close()
}

function onPointerDown(event: PointerEvent) {
  if (open.value && event.target instanceof Node && !picker.value?.contains(event.target)) close()
}

onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown))
watch(() => props.disabled || !hasModels.value, disabled => { if (disabled) close() })
</script>

<template>
  <div class="model-panel">
    <div v-if="Object.values(catalog).some(entry => entry.error)" class="model-errors" role="status">
      <template v-for="(entry, provider) in catalog" :key="provider">
        <p v-if="entry.error">{{ entry.error }}</p>
      </template>
    </div>
    <div class="model-controls">
      <div ref="picker" class="model-picker" @focusout="onFocusOut" @keydown.esc.stop="close(true)">
        <button ref="trigger" class="model-trigger" type="button" :disabled="disabled || !hasModels"
          :aria-label="`${label} · ${selected?.label ?? placeholder}`" :aria-expanded="open" :aria-controls="panelId"
          @click="open ? close() : open = true">
          <Sparkles :size="15" aria-hidden="true" />
          <span>{{ selected?.label ?? placeholder }}</span>
          <ChevronDown :size="13" aria-hidden="true" />
        </button>
        <div v-show="open" :id="panelId" class="model-options">
          <div class="model-option-list">
            <section v-for="group in groups.filter(item => item.models.length)" :key="group.provider">
              <h3>{{ providers[group.provider].label }}{{ expanded ? '' : ' · 推薦' }}</h3>
              <button v-for="item in expanded ? group.models : group.recommended" :key="item.id" class="model-option"
                type="button" :aria-pressed="item.id === model" @click="choose(item.id)">
                <span>{{ item.label }}</span>
                <Check v-if="item.id === model" :size="15" aria-hidden="true" />
              </button>
            </section>
          </div>
          <button v-if="hasMore" type="button" class="model-more" :aria-expanded="expanded" @click="expanded = !expanded">
            {{ expanded ? '只看推薦模型' : '更多模型' }}
          </button>
        </div>
      </div>
      <button v-if="hasKey" class="icon-button" type="button" :disabled="loading || disabled"
        :aria-label="loading ? '正在更新模型清單' : '重新整理模型清單'" title="重新整理模型清單" @click="emit('refresh')">
        <RefreshCw :size="15" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
