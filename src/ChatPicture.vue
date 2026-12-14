<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { X } from '@lucide/vue'
import type { ChatImage } from '../shared/chat'

const props = defineProps<{ image?: ChatImage; preview?: string; alt: string }>()
const url = computed(() => props.image ? `/api/images?id=${encodeURIComponent(props.image.id)}` : props.preview)
const showing = ref(false)
const viewer = ref<HTMLDialogElement>()
const thumbnail = ref<HTMLButtonElement>()

async function openViewer() {
  showing.value = true
  await nextTick()
  viewer.value?.showModal()
}

function onClose() {
  showing.value = false
  thumbnail.value?.focus({ preventScroll: true })
}
</script>

<template>
  <button v-if="image && url" ref="thumbnail" type="button" class="chat-picture chat-picture-trigger"
    :aria-label="`放大${alt}`" aria-haspopup="dialog" @click="openViewer">
    <img :src="url" :alt="alt" decoding="async" loading="lazy" />
  </button>
  <img v-else-if="url" :src="url" :alt="alt" class="chat-picture chat-picture-preview" />
  <Teleport to="body">
    <dialog v-if="showing && url" ref="viewer" class="image-viewer" :aria-label="alt" @close="onClose"
      @click.self="viewer?.close()" @keydown.esc.stop>
      <button type="button" class="icon-button image-viewer-close" aria-label="關閉圖片預覽"
        title="關閉圖片預覽" autofocus @click="viewer?.close()"><X :size="24" aria-hidden="true" /></button>
      <img :src="url" :alt="alt" />
    </dialog>
  </Teleport>
</template>
