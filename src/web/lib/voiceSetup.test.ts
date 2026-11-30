import { describe, expect, it } from 'vitest'
import type { GroupState, IntegrationView, VoiceSetup } from '../../shared/api'
import { dictationReady, voiceSetupOf, voiceStatus } from './voiceSetup'

function integrations(ready: Partial<Record<IntegrationView['id'], boolean>>): IntegrationView[] {
  return (['sarvam', 'wispr', 'llm', 'vobiz'] as const).map((id) => ({
    id,
    ready: Boolean(ready[id]),
    missing: ready[id] ? [] : ['key'],
  }))
}

function group(options: { isAdmin?: boolean; isDemo?: boolean; ready?: Partial<Record<IntegrationView['id'], boolean>>; voiceSetup?: VoiceSetup }): GroupState {
  return {
    group: { id: 'g', name: 'Family', inviteCode: 'FAMILY', isDemo: options.isDemo ?? false },
    me: { id: 'm', name: 'Meera', language: 'en', isAdmin: options.isAdmin ?? false, online: true },
    members: [],
    messages: [],
    decisions: [],
    calls: [],
    notifications: [],
    integrations: integrations(options.ready ?? {}),
    ...(options.voiceSetup ? { voiceSetup: options.voiceSetup } : {}),
  } as unknown as GroupState
}

describe('voice status', () => {
  it('asks an own-group admin to add a key when none is set', () => {
    expect(voiceStatus(group({ isAdmin: true, voiceSetup: { canConfigure: true, groupKeyConfigured: false } }))).toBe('admin-setup')
  })

  it('tells a member to ask the admin in their own group', () => {
    expect(voiceStatus(group({ isAdmin: false }))).toBe('member-setup')
  })

  it('never offers key entry in the demo, even to a demo admin', () => {
    const demo = group({ isAdmin: true, isDemo: true })
    expect(voiceStatus(demo)).toBe('demo')
    expect(voiceSetupOf(demo).canConfigure).toBe(false)
  })

  it('does not let a server-declared admin configure a demo group', () => {
    const demo = group({ isDemo: true, voiceSetup: { canConfigure: true, groupKeyConfigured: false } })
    expect(voiceSetupOf(demo).canConfigure).toBe(false)
    expect(voiceStatus(demo)).toBe('demo')
  })

  it('reports a group-saved key as ready for the whole group', () => {
    const ready = group({ isAdmin: true, ready: { sarvam: true }, voiceSetup: { canConfigure: true, groupKeyConfigured: true } })
    expect(voiceStatus(ready)).toBe('group-key')
  })

  it('reports a deployment-provided key without offering a group key', () => {
    const deployment = group({ isAdmin: true, ready: { sarvam: true }, voiceSetup: { canConfigure: true, groupKeyConfigured: false } })
    expect(voiceStatus(deployment)).toBe('deployment-key')
  })

  it('keeps write controls closed when the server sends no voiceSetup', () => {
    expect(voiceSetupOf(group({ isAdmin: true, ready: { sarvam: true } }))).toEqual({ canConfigure: false, groupKeyConfigured: false })
    expect(voiceSetupOf(group({ isAdmin: false }))).toEqual({ canConfigure: false, groupKeyConfigured: false })
  })
})

describe('dictation readiness', () => {
  it('is ready with Sarvam or Wispr, and not otherwise', () => {
    expect(dictationReady(group({ ready: { sarvam: true } }))).toBe(true)
    expect(dictationReady(group({ ready: { wispr: true } }))).toBe(true)
    expect(dictationReady(group({ ready: { llm: true, vobiz: true } }))).toBe(false)
  })
})
