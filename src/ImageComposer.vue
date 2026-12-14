<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ImagePlus, Palette } from '@lucide/vue'
import { maxUploadImageBytes } from '../shared/chat'

const props = defineProps<{ disabled: boolean }>()
const emit = defineEmits<{ error: [message: string] }>()
const image = defineModel<string>('image', { required: true })
const generate = defineModel<boolean>('generate', { required: true })
const processing = defineModel<boolean>('processing', { required: true })
const input = ref<HTMLInputElement>()
let disposed = false
let pane: HTMLElement | null | undefined
let form: HTMLFormElement | null | undefined

async function prepare(file: File) {
  const objectUrl = URL.createObjectURL(file)
  try {
    const picture = new Image()
    picture.src = objectUrl
    await picture.decode()
    const longest = Math.max(picture.naturalWidth, picture.naturalHeight)
    if (longest > 1600 || file.size > maxUploadImageBytes) {
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 1600 / longest)
      canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error()
      context.drawImage(picture, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/webp', 0.85)
    }
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

async function attachFile(file: File) {
  if (props.disabled || processing.value) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
    emit('error', '請選取 20 MB 以下的 PNG、JPEG 或 WebP 圖片。')
    return
  }
  processing.value = true
  emit('error', '')
  try {
    const data = await prepare(file)
    if (data.length > Math.ceil(maxUploadImageBytes / 3) * 4 + 30) {
      if (!disposed) emit('error', '縮小後的圖片仍超過 2 MB，請選擇較小的圖片。')
      return
    }
    if (!disposed) image.value = data
  } catch {
    if (!disposed) emit('error', '無法開啟這張圖片，請更換檔案。')
  } finally {
    if (!disposed) processing.value = false
  }
}

function readFile(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ''
  if (file) void attachFile(file)
}

function onPaste(event: ClipboardEvent) {
  const clipboard = event.clipboardData
  const photo = Array.from(clipboard?.files ?? []).find(file => file.type.startsWith('image/'))
    ?? Array.from(clipboard?.items ?? []).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile()
  if (!photo || props.disabled || processing.value) return
  event.preventDefault()
  void attachFile(photo)
}

function onDragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  const enabled = !props.disabled && !processing.value
  event.dataTransfer.dropEffect = enabled ? 'copy' : 'none'
  if (enabled) pane?.setAttribute('data-image-drop', '')
}

function onDragLeave(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node) || !pane?.contains(event.relatedTarget)) {
    pane?.removeAttribute('data-image-drop')
  }
}

function onDrop(event: DragEvent) {
  pane?.removeAttribute('data-image-drop')
  const files = event.dataTransfer?.files
  if (!files?.length) return
  event.preventDefault()
  void attachFile(Array.from(files).find(file => file.type.startsWith('image/')) ?? files[0])
}

onMounted(() => {
  form = input.value?.form
  pane = form?.closest<HTMLElement>('[data-image-drop-area]')
  form?.addEventListener('paste', onPaste)
  pane?.addEventListener('dragover', onDragOver)
  pane?.addEventListener('dragleave', onDragLeave)
  pane?.addEventListener('drop', onDrop)
})

onBeforeUnmount(() => {
  disposed = true
  form?.removeEventListener('paste', onPaste)
  pane?.removeEventListener('dragover', onDragOver)
  pane?.removeEventListener('dragleave', onDragLeave)
  pane?.removeEventListener('drop', onDrop)
  pane?.removeAttribute('data-image-drop')
  if (processing.value) processing.value = false
})
</script>

<template>
  <input ref="input" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="readFile" />
  <button type="button" class="icon-button" title="上傳圖片，也可拖放或貼上" aria-label="上傳圖片" :disabled="disabled || processing" @click="input?.click()">
    <ImagePlus :size="17" aria-hidden="true" />
  </button>
  <button type="button" class="icon-button image-mode-toggle" title="生成圖片" aria-label="生成圖片"
    :aria-pressed="generate" :disabled="disabled" @click="generate = !generate">
    <Palette :size="17" aria-hidden="true" />
  </button>
</template>
