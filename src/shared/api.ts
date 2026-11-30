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

export type PublicMember = Omit<MemberView, 'phone'> & { hasPhone: boolean }

export type MessageView = {
  id: string
  memberId: string
  status: 'draft' | 'posted'
  kind: IntentKind
  language: Language
  text: string
  translations: Translations
  hasAudio: boolean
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

export type IntegrationId = 'sarvam' | 'wispr' | 'llm' | 'openrouter' | 'vobiz'

export type IntegrationView = {
  id: IntegrationId
  ready: boolean
  missing: string[]
}

export type SettingKey =
  | 'wispr_api_key'
  | 'anthropic_api_key'
  | 'sarvam_api_key'
  | 'openrouter_api_key'
  | 'openrouter_model'
  | 'vobiz_auth_id'
  | 'vobiz_auth_token'
  | 'vobiz_from_number'

export const SETTING_KEYS: SettingKey[] = [
  'wispr_api_key',
  'anthropic_api_key',
  'sarvam_api_key',
  'openrouter_api_key',
  'openrouter_model',
  'vobiz_auth_id',
  'vobiz_auth_token',
  'vobiz_from_number',
]

export type GroupState = {
  group: { id: string; name: string; inviteCode: string; isDemo: boolean }
  me: MemberView
  members: PublicMember[]
  messages: MessageView[]
  decisions: DecisionView[]
  calls: CallView[]
  notifications: NotificationView[]
  integrations: IntegrationView[]
  // Present only when the server has an inbound Vobiz number configured (E.164).
  dialInNumber?: string
}

// Short-lived, single-use PIN a member reads out in their own dial-in call.
export type DialInPin = { pin: string; expiresAt: string }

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
export type TranscriptionBody = { language: Language; audioBase64: string }
export type TranscriptionResult = { text: string }
export type DraftResult = { message: MessageView; suggestion: Suggestion }
export type ConfirmBody = Omit<Suggestion, 'source'>
export type SpeechBody = { text: string; language: Language }
export type VoteBody = { choice: 'agree' | 'object'; version?: number }
export type AcknowledgeBody = { version: number }
export type WithdrawBody = { reason: string }
export type CallDigitBody = { digit: string }
export type SettingsBody = Partial<Record<SettingKey, string>>
export type SocketEvent = { type: 'state'; state: GroupState }

export type SpeechAudio = { audios: string[] }
