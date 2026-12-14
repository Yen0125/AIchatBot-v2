<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ name: string; memberId?: string | null }>()
const initials = computed(() => {
  const letters = Array.from(props.name.trim())
  if (/^[A-Za-z]/.test(props.name)) {
    return props.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
  }
  return letters.slice(0, 2).join('') || '?'
})
const hue = computed(() => {
  let hash = 0
  for (const character of props.memberId ?? props.name) hash = (hash * 31 + character.charCodeAt(0)) % 360
  return hash
})
</script>

<template>
  <span class="team-avatar" :style="{ '--avatar-hue': hue }" aria-hidden="true">{{ initials }}</span>
</template>
