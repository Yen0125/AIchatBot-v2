import type { ChatImage, Model } from './chat.js'

export interface Team {
  id: string
  name: string
  isOwner: boolean
}

export interface TeamConversation {
  id: string
  title: string
}

export interface TeamTurn {
  id: string
  author: string
  memberId: string | null
  mentions: TeamMention[]
  question: string
  model: Model
  answer: string | null
  questionImage?: ChatImage
  answerImage?: ChatImage
  status: 'pending' | 'done' | 'failed'
}

export interface TeamMember {
  id: string
  name: string
  isOwner: boolean
}

export interface TeamMention {
  memberId: string
  name: string
  start: number
  end: number
}

export interface MemberMessage {
  id: string
  memberId: string
  author: string
  content: string
  mentions: TeamMention[]
}

export type TeamChannel = 'ai' | 'members'

export interface TeamSnapshot {
  team: Team
  revision: number
  conversationId: string | null
  before: number | null
  members: TeamMember[]
  viewerId: string
  conversations: TeamConversation[]
  turns: TeamTurn[]
  memberMessages: MemberMessage[]
}

export interface TeamWorkspaceData {
  teams: Team[]
  snapshot: TeamSnapshot | null
}

export function teamMentionOptions(members: Pick<TeamMember, 'id' | 'name'>[]) {
  const names = members.map(member => member.name.replace(/[@\p{C}]/gu, '').replace(/\s+/g, ' ').trim() || '成員')
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return members.map((member, index) => ({
    ...member,
    label: counts.get(names[index]) === 1 ? names[index] : `${names[index]}·${member.id.replace(/-/g, '').slice(0, 8)}`,
  }))
}

export function findTeamMentions(content: string, members: Pick<TeamMember, 'id' | 'name'>[]): TeamMention[] {
  if (!content.includes('@')) return []
  const options = teamMentionOptions(members).sort((left, right) => right.label.length - left.label.length)
  const mentions: TeamMention[] = []
  for (let start = content.indexOf('@'); start !== -1; start = content.indexOf('@', start + 1)) {
    if (start > 0 && /[A-Za-z0-9_.@+-]/.test(content[start - 1])) continue
    const option = options.find(member => {
      const end = start + 1 + member.label.length
      const next = content[end]
      return content.startsWith(member.label, start + 1) && (next === undefined || /[\s\p{P}\p{S}]/u.test(next))
    })
    if (option) {
      mentions.push({ memberId: option.id, name: option.name, start, end: start + 1 + option.label.length })
    }
  }
  return mentions
}
