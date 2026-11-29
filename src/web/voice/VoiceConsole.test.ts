import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GroupState, IntegrationView, Session } from '../../shared/api'
import { GroupContext, type GroupContextValue } from '../lib/context'
import type { Api } from '../lib/api'
import { translator } from '../i18n'
import { VoiceConsolePanel } from './VoiceConsole'

function markup(integrations: IntegrationView[] = []) {
  let apiCalls = 0
  const api = new Proxy({}, { get: () => () => { apiCalls += 1; return Promise.resolve({}) } }) as unknown as Api
  const state = {
    group: { id: 'group-1', name: 'Family', inviteCode: 'FAMILY', isDemo: false },
    me: { id: 'member-1', name: 'Meera', language: 'en', callOpptIn: false, isAdmin: true, online: true },
    members: [{ id: 'member-1', name: 'Meera', language: 'en', callOpptIn: false, isAdmin: true, online: true, hasPhone: false }],
    messages: [],
    decisions: [],
    calls: [],
    notifications: [],
    integrations,
  } as GroupState
  const session: Session = { token: 'token', groupId: 'group-1', memberId: 'member-1', name: 'Meera', language: 'en', groupName: 'Family' }
  const value: GroupContextValue = {
    state,
    session,
    api,
    t: translator('en'),
    run: async () => true,
    busy: false,
    recapEntry: 0,
    spokenRecapEntry: { current: -1 },
    active: true,
  }
  const html = renderToStaticMarkup(createElement(GroupContext.Provider, { value }, createElement(VoiceConsolePanel, { onClose: () => undefined })))
  return { html, apiCalls: () => apiCalls }
}

describe('VoiceConsolePanel without transcription', () => {
  it('shows the typed command form, the three command buttons and the setup note', () => {
    const { html } = markup()
    expect(html).toContain('Or type a command')
    expect(html).toContain('<input')
    expect(html).toContain('What is the plan')
    expect(html).toContain('What changed')
    expect(html).toContain('What needs my attention')
    expect(html).toContain('Voice input is not set up. Typed and button commands still work.')
  })

  it('disables the microphone', () => {
    expect(markup().html).toMatch(/class="voice-mic"[^>]*disabled=""/)
  })

  it('renders without calling the API', () => {
    expect(markup().apiCalls()).toBe(0)
  })
})

describe('VoiceConsolePanel with a transcription integration', () => {
  it('enables the microphone and omits the setup note when sarvam is ready', () => {
    const { html } = markup([{ id: 'sarvam', ready: true, missing: [] }])
    expect(html).not.toContain('Voice input is not set up')
    expect(html).not.toMatch(/class="voice-mic"[^>]*disabled=""/)
  })
})
