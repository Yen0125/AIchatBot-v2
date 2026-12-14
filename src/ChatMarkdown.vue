<script lang="ts">
import MarkdownIt from 'markdown-it'

const markdown = new MarkdownIt({ html: false, breaks: true })
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content) || '（圖片）'
</script>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ content: string }>()
const rendered = computed(() => markdown.render(props.content))
</script>

<template>
  <div class="markdown" v-html="rendered"></div>
</template>
