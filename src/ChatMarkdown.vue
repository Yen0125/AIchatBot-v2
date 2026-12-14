<script lang="ts">
import MarkdownIt from 'markdown-it'

const markdown = new MarkdownIt({ html: false, breaks: true })
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content) || '（圖片）'
const defaultLinkOpen = markdown.renderer.rules.link_open
markdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet('href') ?? ''
  if (/^https?:\/\//i.test(href)) {
    tokens[idx].attrSet('target', '_blank')
    tokens[idx].attrSet('rel', 'noopener noreferrer')
  }
  return defaultLinkOpen ? defaultLinkOpen(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { splitOpenUISegments } from '../shared/openui'
import OpenUIRenderer from './OpenUIRenderer.vue'

const props = defineProps<{ content: string }>()
const emit = defineEmits<{ action: [prompt: string] }>()

const segments = computed(() => splitOpenUISegments(props.content))
const hasOpenUI = computed(() => segments.value.some(segment => segment.kind === 'openui'))
const rendered = computed(() => (hasOpenUI.value ? '' : markdown.render(props.content)))

function renderMarkdown(text: string) {
  return markdown.render(text)
}
</script>

<template>
  <div v-if="!hasOpenUI" class="markdown" v-html="rendered"></div>
  <div v-else class="chat-rich-content">
    <template v-for="(segment, index) in segments" :key="index">
      <div v-if="segment.kind === 'markdown'" class="markdown" v-html="renderMarkdown(segment.content)"></div>
      <OpenUIRenderer v-else :source="segment.content" @action="emit('action', $event)" />
    </template>
  </div>
</template>
