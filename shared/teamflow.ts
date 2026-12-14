export interface TeamFlowProject {
  id: string
  name: string
  status: string
  isLeader: boolean
}

export interface TeamFlowProjects {
  linked: boolean
  projects: TeamFlowProject[]
}

export type TeamFlowLinkState = 'linked' | 'unlinked' | 'revocation_pending'

export type TeamFlowGradeResult =
  | { status: 'scored'; score: number; maxScore: 100 }
  | { status: 'insufficient_evidence'; score: null; maxScore: 100 }
