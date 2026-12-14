<script setup lang="ts">
import { computed } from 'vue'
import type { TeamMention } from '../shared/teams'
import TeamAvatar from './TeamAvatar.vue'

const props = defineProps<{
  author: string
  memberId: string | null
  content: string
  mentions: TeamMention[]
  viewerId: string
}>()

const isOwnMessage = computed(() => Boolean(props.viewerId) && props.viewerId === props.memberId)

const segments = computed(() => {
  const items: { text: string; mention?: TeamMention }[] = []
  let cursor = 0
  for (const mention of props.mentions) {
    if (mention.start < cursor || mention.end <= mention.start || mention.end > props.content.length) continue
    items.push({ text: props.content.slice(cursor, mention.start) })
    items.push({ text: props.content.slice(mention.start, mention.end), mention })
    cursor = mention.end
  }
  items.push({ text: props.content.slice(cursor) })
  return items
})
</script>

<template>
  <div class="team-speaker" :class="{ 'team-speaker-own': isOwnMessage }">
    <TeamAvatar :name="author" :member-id="memberId" />
    <div class="team-speaker-body">
      <h3>{{ author }} <small v-if="isOwnMessage">你</small></h3>
      <p class="team-question"><template v-for="(item, index) in segments" :key="index"><mark
        v-if="item.mention" class="team-mention" :class="{ 'mentions-viewer': item.mention.memberId === viewerId }"
        :title="item.mention.memberId === viewerId ? '提及你' : item.mention.name">{{ item.text }}</mark><template
        v-else>{{ item.text }}</template></template></p>
      <slot />
    </div>
  </div>
</template>
