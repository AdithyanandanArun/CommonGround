import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GroupState, IntegrationView, Session, VoiceSetup as VoiceSetupState } from '../../shared/api'
import type { Api } from '../lib/api'
import { GroupContext, type GroupContextValue } from '../lib/context'
import { translator } from '../i18n'
import { VoiceSetup } from './VoiceSetup'

const session: Session = { token: 'token', groupId: 'g', memberId: 'm', name: 'Meera', language: 'en', groupName: 'Family' }

function state(options: { isAdmin: boolean; isDemo?: boolean; sarvamReady?: boolean; voiceSetup?: VoiceSetupState }): GroupState {
  const integrations: IntegrationView[] = [
    { id: 'sarvam', ready: Boolean(options.sarvamReady), missing: options.sarvamReady ? [] : ['sarvam_api_key'] },
    { id: 'wispr', ready: false, missing: ['wispr_api_key'] },
  ]
  return {
    group: { id: 'g', name: 'Family', inviteCode: 'FAMILY', isDemo: options.isDemo ?? false },
    me: { id: 'm', name: 'Meera', language: 'en', isAdmin: options.isAdmin, online: true },
    members: [],
    messages: [],
    decisions: [],
    calls: [],
    notifications: [],
    integrations,
    ...(options.voiceSetup ? { voiceSetup: options.voiceSetup } : {}),
  } as unknown as GroupState
}

function render(variant: 'composer' | 'settings', groupState: GroupState) {
  // Markup only: no request is made, so the api stub just records nothing.
  const api = new Proxy({}, { get: () => () => Promise.resolve({}) }) as unknown as Api
  const value: GroupContextValue = {
    state: groupState,
    session,
    api,
    t: translator('en'),
    run: async () => true,
    busy: false,
    recapEntry: 0,
    spokenRecapEntry: { current: -1 },
    active: true,
  }
  return renderToStaticMarkup(createElement(GroupContext.Provider, { value }, createElement(VoiceSetup, { variant, onCreateGroup: () => undefined, onOpenSettings: () => undefined })))
}

describe('composer voice setup', () => {
  it('gives an own-group admin one password field and a save action', () => {
    const html = render('composer', state({ isAdmin: true, voiceSetup: { canConfigure: true, groupKeyConfigured: false } }))
    expect(html.match(/type="password"/g)?.length).toBe(1)
    expect(html).toContain('name="sarvam-api-key"')
    expect(html).toContain('autoComplete="off"')
    expect(html).toContain('Save key')
    expect(html).toContain('It is stored encrypted on the server and is never saved in this browser.')
  })

  it('tells a member to ask the admin, with no key field', () => {
    const html = render('composer', state({ isAdmin: false }))
    expect(html).not.toContain('type="password"')
    expect(html).toContain('Ask the group admin')
    expect(html).toContain('Open Group settings')
  })

  it('routes the demo to a new group and never shows a key field', () => {
    const html = render('composer', state({ isAdmin: true, isDemo: true }))
    expect(html).not.toContain('type="password"')
    expect(html).toContain('The demo cannot store keys')
    expect(html).toContain('Create a group')
  })

  it('renders nothing once a Sarvam key is ready', () => {
    expect(render('composer', state({ isAdmin: true, sarvamReady: true, voiceSetup: { canConfigure: true, groupKeyConfigured: true } }))).toBe('')
  })
})

describe('settings voice setup', () => {
  it('lets the admin replace or remove a group key, and the removal is a confirmed step', () => {
    const html = render('settings', state({ isAdmin: true, sarvamReady: true, voiceSetup: { canConfigure: true, groupKeyConfigured: true } }))
    expect(html).toContain('Ready. This group uses its saved Sarvam key.')
    expect(html).toContain('Remove key')
    expect(html.match(/type="password"/g)?.length).toBe(1)
    // The confirm copy appears only after the Remove button is pressed.
    expect(html).not.toContain('Yes, remove key')
  })

  it('shows a non-admin the read-only state', () => {
    const html = render('settings', state({ isAdmin: false, sarvamReady: true, voiceSetup: { canConfigure: false, groupKeyConfigured: true } }))
    expect(html).not.toContain('Remove key')
    expect(html).toContain('Only the group admin can change this key.')
  })

  it('explains a deployment key without offering a group key field', () => {
    const html = render('settings', state({ isAdmin: true, sarvamReady: true, voiceSetup: { canConfigure: true, groupKeyConfigured: false } }))
    expect(html).toContain('This service provides the Sarvam key')
    expect(html).not.toContain('type="password"')
  })

  it('shows the single key field to an admin who needs to set one up', () => {
    const html = render('settings', state({ isAdmin: true, voiceSetup: { canConfigure: true, groupKeyConfigured: false } }))
    expect(html.match(/type="password"/g)?.length).toBe(1)
    expect(html).toContain('It is stored encrypted on the server and is never saved in this browser.')
  })

  it('never shows key entry in the demo', () => {
    const html = render('settings', state({ isAdmin: true, isDemo: true }))
    expect(html).not.toContain('type="password"')
    expect(html).toContain('Create a group')
  })
})
