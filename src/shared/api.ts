import type { Decision, Language, Member } from '../engine/types'

export type { Language } from '../engine/types'

export const LANGUAGES: Language[] = ['ml', 'hi', 'ta', 'en']

export type Translations = Partial<Record<Language, string>>

export type IntentKind =
  | 'proposal'
  | 'commitment'
  | 'question'
  | 'constraint'
  | 'agree'
  | 'object'
  | 'change'
  | 'chat'

export type Suggestion = {
  kind: IntentKind
  text: string
  affectedMemberIds: string[]
  dependsOn: string[]
  targetDecisionId?: string
  source: 'rules' | 'llm'
}

export type MemberView = Member & { isAdmin: boolean; online: boolean }

export type PublicMember = Omit<MemberView, 'phone'> & { hasPhone: boolean; unreadCount?: number }

export type MessageView = {
  id: string
  memberId: string
  status: 'draft' | 'posted'
  kind: IntentKind
  language: Language
  text: string
  translations: Translations
  hasAudio: boolean
  actions?: { kind: IntentKind; text: string; decisionId?: string; translations?: Translations }[]
  responses?: { memberId: string; choice: 'agree' | 'object' }[]
  decisionId?: string
  createdAt: string
}

export type DecisionView = Decision & {
  authorId: string
  language: Language
  translations: Translations
  messageIds: string[]
  waitingOn: string[]
  unacknowledged: string[]
}

export type CallStatus =
  | 'queued'
  | 'ringing'
  | 'answered'
  | 'acknowledged'
  | 'objected'
  | 'no_answer'
  | 'failed'
  | 'cancelled'

export type CallStep = 'identity' | 'decision' | 'done'

export type CallView = {
  id: string
  memberId: string
  decisionId: string
  version: number
  status: CallStatus
  step: CallStep
  attempt: number
  provider: 'simulated' | 'vobiz'
  prompt: string
  notBefore: string
  updatedAt: string
}

export type NotificationView = {
  id: string
  memberId: string
  decisionId: string
  version: number
  kind: 'agreed' | 'reopened' | 'call_failed'
  read: boolean
  createdAt: string
}

export type IntegrationId = 'sarvam' | 'wispr' | 'llm' | 'vobiz'

export type IntegrationView = {
  id: IntegrationId
  ready: boolean
  missing: string[]
}

export type SettingKey =
  | 'wispr_api_key'
  | 'anthropic_api_key'
  | 'vobiz_auth_id'
  | 'vobiz_auth_token'
  | 'vobiz_from_number'

export const SETTING_KEYS: SettingKey[] = [
  'wispr_api_key',
  'anthropic_api_key',
  'vobiz_auth_id',
  'vobiz_auth_token',
  'vobiz_from_number',
]

// Group voice setup, shared by the admin controls. Only booleans: a saved key is never sent back.
export type VoiceSetup = { canConfigure: boolean; groupKeyConfigured: boolean }
export type VoiceSettingsBody = { sarvamApiKey: string }
export type VoiceSettingsResult = { ok: true; voiceSetup: VoiceSetup }

export type GroupState = {
  needsReconciliation?: boolean
  voiceSetup?: VoiceSetup
  revision?: number
  formerMembers?: { id: string; name: string }[]
  testingMode?: boolean
  group: { id: string; name: string; inviteCode: string; isDemo: boolean; creatorMemberId?: string }
  me: MemberView
  members: PublicMember[]
  messages: MessageView[]
  decisions: DecisionView[]
  calls: CallView[]
  notifications: NotificationView[]
  integrations: IntegrationView[]
}

export type ProfileView = { id: string; name: string; language: Language }

export type Session = {
  profileId?: string
  token: string
  groupId: string
  memberId: string
  name: string
  language: Language
  groupName: string
}

export type CreateGroupBody = { groupName: string; name: string; language: Language; phone?: string; callOptIn?: boolean }
export type JoinBody = { inviteCode: string; name: string; language: Language; phone?: string; callOptIn?: boolean }
export type AddMemberBody = { name: string; language: Language; phone?: string; callOptIn: boolean }
export type UpdateMeBody = { name?: string; language?: Language; phone?: string; callOptIn?: boolean }
export type DraftBody = { text: string; language: Language; audioBase64?: string }
export type DraftResult = { message: MessageView; suggestion: Suggestion }
export type ConfirmBody = Omit<Suggestion, 'source'>
export type VoteBody = { choice: 'agree' | 'object'; version?: number }
export type AcknowledgeBody = { version: number }
export type WithdrawBody = { reason: string }
export type CallDigitBody = { digit: string }
export type SettingsBody = Partial<Record<SettingKey, string>>
export type SocketEvent = { type: 'state'; state: GroupState }

export type SpeechAudio = { audios: string[] }

export type LocalAccount = { id: string; name: string; email: string; language: Language }
export type AuthResult = { account: LocalAccount; token: string; sessions: Session[]; recoveryCodes?: string[] }

export type ConversationSummary = { ready?: boolean; text: string; language: Language; hasUpdates: boolean; source: 'ai' | 'fallback' | 'plan'; messageCount: number }
export type InboxEntry = { groupId: string; unreadCount: number }

export type SendResult = { sent: boolean; clarification?: { index: number; text: string; candidates: { id: string; text: string; version: number }[] }[] }
