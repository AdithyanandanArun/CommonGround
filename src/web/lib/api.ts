import type { PlanVisit } from './plan'
import type {
  ConversationSummary,
  SendResult,
  InboxEntry,
  AuthResult,
  AddMemberBody,
  Language,
  SpeechAudio,
  ConfirmBody,
  CreateGroupBody,
  DraftBody,
  DraftResult,
  GroupState,
  JoinBody,
  Session,
  UpdateMeBody,
  VoiceSettingsBody,
  VoiceSettingsResult,
} from '../../shared/api'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`/api${path}`, {
    method,
    headers,
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new ApiError(response.status, data.error ?? `Request failed (${response.status})`)
  }
  return data as T
}

export const publicApi = {
  authenticate: (register: boolean, body: { name: string; email: string; password: string; language?: Language }, profileToken?: string) => request<AuthResult>('POST', `/auth/${register ? 'register' : 'login'}`, body, profileToken),
  recover: (body: {email:string;password:string;recoveryCode:string}) => request('POST', '/auth/recover', body),
  recoveryCodes: (token:string,password:string) => request<{recoveryCodes:string[]}>('POST', '/account/recovery-codes', {password},token),
  deleteAccount: (token:string,password:string) => request('DELETE', '/account', {password},token),
  exportAccount: (token:string) => request<unknown>('GET', '/account/export', undefined,token),
  accountMe: (token: string) => request<Omit<AuthResult, 'token'>>('GET', '/auth/me', undefined, token),
  logout: (token: string) => request('POST', '/auth/logout', {}, token),
  accountGroup: (token: string, body: { groupName?: string; inviteCode?: string; phone?: string; callOptIn?: boolean }) => request<Session>('POST', '/account/groups', body, token),
  createGroup: (body: CreateGroupBody) => request<Session>('POST', '/groups', body),
  join: (body: JoinBody) => request<Session>('POST', '/join', body),
  invite: (code: string) =>
    request<{ groupName: string }>('GET', `/invites/${encodeURIComponent(code)}`),
  demo: () => request<{ sessions: Session[] }>('POST', '/demo', {}),
}

export function createApi(token: string) {
  const call = <T = { ok: true }>(method: string, path: string, body?: unknown) =>
    request<T>(method, path, body, token)

  return {
    reconcileConversation: () => call<{ repaired: number }>('POST', '/conversation/reconcile', {}),
    respondToMessage: (id: string, choice: 'agree' | 'object', decisionId?: string, version?: number, actionIndex?: number) => call('POST', `/messages/${id}/respond`, { choice, decisionId, version, actionIndex }),
    inbox: () => call<{ groups: InboxEntry[] }>('GET', '/inbox'),
    markRead: (messageId: string) => call('POST', '/read', { messageId }),
    summary: (previous?: PlanVisit, signal?: AbortSignal) => request<ConversationSummary>('POST', '/summary', { previous }, token, signal),
    refreshTranslations: () => call('POST', '/translations/refresh', {}),
    sendAutomatically: (id: string, text: string, targets?: Record<string,{decisionId:string;version:number}>, asChat?: boolean) => call<SendResult>('POST', `/messages/${id}/send`, { text, targets, asChat }),
    callMember: (memberId: string) => call('POST', `/members/${memberId}/call`, {}),
    createGroup: (groupName: string) => call<Session>('POST', '/groups', { groupName }),
    joinWithProfile: (inviteCode: string) => call<Session>('POST', '/join-with-profile', { inviteCode }),
    speech: (text: string, language: Language, rate: number, signal?: AbortSignal) => request<SpeechAudio>('POST', '/speech', { text, language, rate }, token, signal),
    state: () => call<GroupState>('GET', '/state'),
    // Empty string removes the group's Sarvam key. The key is sent once and never stored in the browser.
    saveVoiceSettings: (sarvamApiKey: string) => call<VoiceSettingsResult>('PUT', '/voice-settings', { sarvamApiKey } satisfies VoiceSettingsBody),
    draft: (body: DraftBody) => call<DraftResult>('POST', '/messages', body),
    confirm: (id: string, body: ConfirmBody) => call('POST', `/messages/${id}/confirm`, body),
    discard: (id: string) => call('DELETE', `/messages/${id}`),
    vote: (id: string, choice: 'agree' | 'object', version: number) =>
      call('POST', `/decisions/${id}/vote`, { choice, version }),
    acknowledge: (id: string, version: number) =>
      call('POST', `/decisions/${id}/acknowledge`, { version }),
    withdraw: (id: string, reason: string) => call('POST', `/decisions/${id}/withdraw`, { reason }),
    addMember: (body: AddMemberBody) => call('POST', '/members', body),
    leaveGroup: () => call('POST', '/group/leave'),
    visit: () => call<{revision:number;snapshot:PlanVisit|null}>('GET', '/visit'),
    deleteGroup: () => call('DELETE', '/group'),
    updateProfile: (body: { name?: string; language?: Language }) => call('PATCH', '/profile', body),
    updateMe: (body: UpdateMeBody) => call('PATCH', '/me', body),
    readNotification: (id: string) => call('POST', `/notifications/${id}/read`, {}),
    answerCall: (id: string) => call('POST', `/calls/${id}/answer`, {}),
    declineCall: (id: string) => call('POST', `/calls/${id}/decline`, {}),
    pressDigit: (id: string, digit: string) => call('POST', `/calls/${id}/digit`, { digit }),
    audioUrl: (messageId: string) =>
      `/api/messages/${messageId}/audio?token=${encodeURIComponent(token)}`,
    socketUrl: () =>
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/socket?token=${encodeURIComponent(token)}`,
  }
}

export type Api = ReturnType<typeof createApi>
