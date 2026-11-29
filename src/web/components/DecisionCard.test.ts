import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DecisionView, GroupState, Session } from '../../shared/api'
import { GroupContext, type GroupContextValue } from '../lib/context'
import type { Api } from '../lib/api'
import { translator } from '../i18n'
import { DecisionCard } from './DecisionCard'

const decision = (overrides: Partial<DecisionView> = {}): DecisionView => ({
  id: 'decision-1',
  groupId: 'group-1',
  status: 'agreed',
  dependsOn: [],
  authorId: 'member-1',
  language: 'en',
  translations: {},
  messageIds: [],
  waitingOn: [],
  unacknowledged: ['member-1'],
  versions: [
    {
      number: 1,
      text: 'Book the taxi for Monday.',
      eligibleMemberIds: ['member-1', 'member-2'],
      affectedMemberIds: ['member-1'],
      votes: [],
      acknowledgements: [],
      createdAt: '2026-11-29T17:30:00.000Z',
    },
  ],
  ...overrides,
})

function markup(options: { number?: string; item?: DecisionView } = {}) {
  const item = options.item ?? decision()
  const state = {
    group: { id: 'group-1', name: 'Family', inviteCode: 'FAMILY', isDemo: false },
    me: { id: 'member-1', name: 'Meera', language: 'en', callOpptIn: false, isAdmin: true, online: true },
    members: [
      { id: 'member-1', name: 'Meera', language: 'en', callOpptIn: false, isAdmin: true, online: true, hasPhone: false },
      { id: 'member-2', name: 'Arjun', language: 'en', callOpptIn: false, isAdmin: false, online: false, hasPhone: false },
    ],
    messages: [],
    decisions: [item],
    calls: [],
    notifications: [],
    integrations: [],
    ...(options.number ? { dialInNumber: options.number } : {}),
  } as GroupState
  const session: Session = {
    token: 'token',
    groupId: 'group-1',
    memberId: 'member-1',
    name: 'Meera',
    language: 'en',
    groupName: 'Family',
  }
  const value: GroupContextValue = {
    state,
    session,
    api: { dialInPin: async () => ({ pin: '123456', expiresAt: '2026-11-29T17:45:00.000Z' }) } as unknown as Api,
    t: translator('en'),
    run: async () => true,
    busy: false,
    recapEntry: 0,
    spokenRecapEntry: { current: -1 },
    active: true,
  }
  return renderToStaticMarkup(
    createElement(GroupContext.Provider, { value }, createElement(DecisionCard, { decision: item })),
  )
}

describe('DecisionCard dial-in entry', () => {
  it('offers a PIN entry on an eligible agreed decision when the group has a number', () => {
    const html = markup({ number: '+15550001111' })
    expect(html).toContain('Call in to this decision')
    expect(html).toContain('Get a one-time PIN')
    expect(html).toContain('+15550001111')
  })

  it('hides the entry when the group has no dial-in number', () => {
    expect(markup()).not.toContain('Call in to this decision')
  })

  it('hides the entry when the decision is not agreed or still waiting on another decision', () => {
    expect(markup({ number: '+15550001111', item: decision({ status: 'open' }) })).not.toContain('Call in to this decision')
    expect(markup({ number: '+15550001111', item: decision({ waitingOn: ['decision-2'] }) })).not.toContain('Call in to this decision')
  })

  it('shows the spoken objection reason from the current version', () => {
    const item = decision({ status: 'reopened' })
    item.versions[0] = { ...item.versions[0]!, reason: 'The car is in the shop.' }
    const html = markup({ item })
    expect(html).toContain('Reason given')
    expect(html).toContain('The car is in the shop.')
  })
})
