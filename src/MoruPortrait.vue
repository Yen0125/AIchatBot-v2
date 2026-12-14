<script lang="ts">
export type MoruMood = 'idle' | 'listening' | 'thinking' | 'generating' | 'happy' | 'petted' | 'sleepy' | 'waving' | 'error'
</script>

<script setup lang="ts">
import original from './assets/moru-original.png'

defineProps<{ alt?: string; mood?: MoruMood }>()
</script>

<template>
  <span class="moru-portrait" :class="mood ? `moru-mood-${mood}` : undefined">
    <img :src="original" :alt="alt ?? ''" width="1536" height="1024" decoding="async" draggable="false" />
  </span>
</template>
