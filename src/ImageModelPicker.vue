<script setup lang="ts">
import { imageModelLabels, imageModels, type Provider } from '../shared/chat'

defineProps<{ configured: Provider[]; disabled: boolean }>()
const provider = defineModel<Provider>({ required: true })
</script>

<template>
  <div class="model-panel">
    <select v-model="provider" class="image-model-select" aria-label="選擇圖片生成模型" :disabled="disabled"
      :title="imageModels[provider]">
      <option v-for="(label, id) in imageModelLabels" :key="id" :value="id" :disabled="configured.length > 0 && !configured.includes(id)">
        {{ label }}{{ configured.includes(id) ? '' : '（目前未開放）' }}
      </option>
    </select>
  </div>
</template>
