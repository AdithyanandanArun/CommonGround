import type {
  AddMemberBody,
  ConfirmBody,
  CreateGroupBody,
  DraftBody,
  DraftResult,
  GroupState,
  JoinBody,
  Session,
  SettingsBody,
  SpeechBody,
  UpdateMeBody,
} from '../../shared/api'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new ApiError(response.status, data.error ?? `Request failed (${response.status})`)
  }
  return data as T
}

export const publicApi = {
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
    state: () => call<GroupState>('GET', '/state'),
    draft: (body: DraftBody) => call<DraftResult>('POST', '/messages', body),
    confirm: (id: string, body: ConfirmBody) => call('POST', `/messages/${id}/confirm`, body),
    discard: (id: string) => call('DELETE', `/messages/${id}`),
    vote: (id: string, choice: 'agree' | 'object', version: number) =>
      call('POST', `/decisions/${id}/vote`, { choice, version }),
    acknowledge: (id: string, version: number) =>
      call('POST', `/decisions/${id}/acknowledge`, { version }),
    withdraw: (id: string, reason: string) => call('POST', `/decisions/${id}/withdraw`, { reason }),
    addMember: (body: AddMemberBody) => call('POST', '/members', body),
    updateMe: (body: UpdateMeBody) => call('PATCH', '/me', body),
    readNotification: (id: string) => call('POST', `/notifications/${id}/read`, {}),
    saveSettings: (body: SettingsBody) => call('PUT', '/settings', body),
    answerCall: (id: string) => call('POST', `/calls/${id}/answer`, {}),
    declineCall: (id: string) => call('POST', `/calls/${id}/decline`, {}),
    pressDigit: (id: string, digit: string) => call('POST', `/calls/${id}/digit`, { digit }),
    speech: async (body: SpeechBody): Promise<Blob> => {
      const response = await fetch('/api/speech', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw new ApiError(response.status, 'Speech is not available')
      return response.blob()
    },
    audioUrl: (messageId: string) =>
      `/api/messages/${messageId}/audio?token=${encodeURIComponent(token)}`,
    socketUrl: () =>
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/socket?token=${encodeURIComponent(token)}`,
  }
}

export type Api = ReturnType<typeof createApi>
