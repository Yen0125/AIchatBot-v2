<script setup lang="ts">
import original from './assets/moru-original.png'

defineProps<{ alt?: string }>()
</script>

<template>
  <span class="moru-portrait">
    <img :src="original" :alt="alt ?? ''" width="1536" height="1024" decoding="async" />
  </span>
</template>
