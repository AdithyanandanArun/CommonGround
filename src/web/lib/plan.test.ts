import { describe, expect, it } from 'vitest'
import type { DecisionView, GroupState } from '../../shared/api'
import { buildPlan, planSnapshot } from './plan'

function decision(id: string, status: DecisionView['status'], text: string, number = 1): DecisionView {
  return { id, groupId: 'family', status, authorId: 'arjun', language: 'en', translations: {}, dependsOn: [], waitingOn: [], unacknowledged: [], messageIds: [], versions: [{ number, text, createdAt: '2026-11-29T06:00:00Z', votes: [], acknowledgements: [], eligibleMemberIds: ['arjun'], affectedMemberIds: ['arjun'] }] }
}
function state(decisions: DecisionView[]): GroupState {
  return { group: { id: 'family', name: 'Hospital visit', inviteCode: 'invite', isDemo: true }, me: { id: 'arjun', name: 'Arjun', language: 'en', isAdmin: true, online: true, callOpptIn: false }, members: [{ id: 'arjun', name: 'Arjun', language: 'en', isAdmin: true, online: true, callOpptIn: false, hasPhone: false }], messages: [], decisions, calls: [], notifications: [], integrations: [] }
}

describe('current plan recap', () => {
  it('gives the complete plan, attributes commitments, and separates unresolved suggestions', () => {
    const recap = buildPlan(state([decision('appointment', 'agreed', 'Monday appointment.'), decision('car', 'agreed', "I'll bring the car."), decision('companion', 'open', "I'll accompany her.")]))
    expect(recap.sections.map((section) => section.title)).toEqual(['Confirmed arrangements', 'These suggestions are not confirmed yet'])
    expect(recap.sections[0]?.items).toHaveLength(2)
    expect(recap.sections[0]?.items[1]?.text).toBe("Arjun: I'll bring the car.")
    expect(recap.sections.some((section) => section.title.includes('last visit'))).toBe(false)
  })

  it('highlights decisions agreed while away, including a new version with the same status', () => {
    const previous = planSnapshot(state([decision('taxi', 'open', 'Taxi.'), decision('pickup', 'agreed', '9 AM.')]))
    const recap = buildPlan(state([decision('taxi', 'agreed', 'Taxi.'), decision('pickup', 'agreed', '9:30 AM.', 2), decision('appointment', 'agreed', 'Monday.')]), previous)
    expect(recap.sections.find((section) => section.title === 'Decided since your last visit')?.items.map((item) => item.id)).toEqual(['taxi', 'pickup', 'appointment'])
    expect(recap.sections.flatMap((section) => section.items)).toHaveLength(3)
  })

  it('never announces reopened or dependency-blocked arrangements as confirmed', () => {
    const pickup = { ...decision('pickup', 'agreed', '9 AM.'), waitingOn: ['car'] }
    const recap = buildPlan(state([decision('car', 'reopened', "I'll bring the car."), pickup, decision('appointment', 'agreed', 'Monday.')]))
    expect(recap.sections.find((section) => section.title === 'Confirmed arrangements')?.items.map((item) => item.id)).toEqual(['appointment'])
    expect(recap.sections.find((section) => section.title.includes('again'))?.items[0]?.id).toBe('car')
    expect(recap.sections.find((section) => section.title.includes('not confirmed'))?.items[0]?.id).toBe('pickup')
  })

  it('keeps unavailable translations in their original speech language', () => {
    const item = { ...decision('appointment', 'agreed', 'തിങ്കളാഴ്ച'), language: 'ml' as const }
    const recap = buildPlan(state([item]))
    expect(recap.parts.at(-1)?.language).toBe('ml')
  })

  it('mentions newly withdrawn arrangements only as withdrawn', () => {
    const previous = planSnapshot(state([decision('car', 'agreed', 'Car.')]))
    const recap = buildPlan(state([decision('car', 'withdrawn', 'Car.')]), previous)
    expect(recap.sections.map((section) => section.title)).toEqual(['Withdrawn since your last visit'])
    expect(buildPlan(state([decision('car', 'withdrawn', 'Car.')])).sections).toEqual([])
  })
})

describe('concise grounded narration', () => {
  const words = (group: GroupState, previous?: ReturnType<typeof planSnapshot>) => buildPlan(group, previous).parts.map((part) => part.text).join(' ')

  it('attributes the active change to its speaker and omits copied car and pickup wording', () => {
    const car = { ...decision('car', 'reopened', "I'll bring the car on Monday.", 2), authorId: 'meera', versions: [{ ...decision('car', 'reopened', "I'll bring the car on Monday.", 2).versions[0]!, reason: "I can't bring the car." }] }
    const pickup = { ...decision('pickup', 'reopened', "Let's pick her up at 9 AM.", 2), dependsOn: ['car'] }
    const group = state([decision('appointment', 'agreed', "Let's book the appointment for Monday."), car, pickup])
    group.messages = [{ id: 'change', memberId: 'arjun', decisionId: 'car', kind: 'change', status: 'posted', language: 'en', text: "I can't bring the car.", translations: {}, hasAudio: true, createdAt: '2026-11-29T06:05:00Z' }]
    const spoken = words(group)
    expect(spoken).toContain('Arjun said they can no longer bring the car.')
    expect(spoken).toContain('transport and pickup time')
    expect(spoken).not.toContain("I'll bring")
    expect(spoken).not.toContain('9 AM')
    expect(spoken).not.toContain('Meera said')
  })

  it('drops a superseded cancellation when its replacement is agreed', () => {
    const taxi = { ...decision('car', 'agreed', "Let's book a taxi for Monday.", 3), authorId: 'meera' }
    const group = state([decision('appointment', 'agreed', "Let's book the appointment for Monday."), taxi])
    group.messages = [{ id: 'old-change', memberId: 'arjun', decisionId: 'car', kind: 'change', status: 'posted', language: 'en', text: "I can't bring the car.", translations: {}, hasAudio: false, createdAt: '2026-11-29T06:05:00Z' }]
    expect(words(group)).toContain('The group agreed to book a taxi for Monday.')
    expect(words(group)).not.toContain('car')
    expect(words(group)).not.toContain('no longer')
  })

  it('uses the latest proposal speaker rather than the original author for a revised decision', () => {
    const group = state([decision('food', 'agreed', 'Bring dinner at seven.', 3)])
    group.members.push({ ...group.members[0]!, id: 'meera', name: 'Meera' })
    group.messages = [{ id: 'replacement', memberId: 'meera', decisionId: 'food', kind: 'proposal', status: 'posted', language: 'en', text: 'Bring dinner at seven.', translations: {}, hasAudio: false, createdAt: '2026-11-29T06:05:00Z' }]
    expect(words(group)).toContain('Meera’s current proposal is agreed')
    expect(words(group)).not.toContain('Arjun’s current proposal')
  })

  it('does not turn an unagreed replacement into a confirmed arrangement', () => {
    const taxi = { ...decision('taxi', 'reopened', "Let's book a taxi for Monday.", 3), versions: [{ ...decision('taxi', 'reopened', "Let's book a taxi for Monday.", 3).versions[0]!, reason: "Let's book a taxi for Monday." }] }
    const group = state([taxi])
    group.messages = [{ id: 'taxi', memberId: 'arjun', decisionId: 'taxi', kind: 'proposal', status: 'posted', language: 'en', text: "Let's book a taxi for Monday.", translations: {}, hasAudio: false, createdAt: '2026-11-29T06:05:00Z' }]
    expect(words(group)).toContain('suggested a taxi for Monday, but it is not agreed yet')
    expect(words(group)).not.toContain('The group agreed to book')
  })

  it('excludes obsolete versions, repeated agreements, questions and drafts', () => {
    const item = decision('appointment', 'agreed', 'Monday appointment.', 2)
    item.versions.unshift({ ...item.versions[0]!, number: 1, text: 'Sunday appointment.' })
    const group = state([item])
    group.messages = ['agree', 'question', 'constraint'].map((kind, index) => ({ id: String(index), memberId: 'arjun', kind: kind as 'agree', status: 'draft', language: 'en', text: 'obsolete private draft', translations: {}, hasAudio: false, createdAt: '2026-11-29T06:05:00Z' }))
    expect(words(group)).toContain('Monday appointment')
    expect(words(group)).not.toMatch(/Sunday|obsolete private draft/)
  })

  it('treats indirect dependants as unresolved even if their direct dependency has an agree status', () => {
    const root = decision('car', 'reopened', "I'll bring the car on Monday.")
    const pickup = { ...decision('pickup', 'agreed', "Let's pick her up at 9 AM."), dependsOn: ['car'] }
    const ticket = { ...decision('ticket', 'agreed', 'Buy the ticket.'), dependsOn: ['pickup'] }
    const group = state([root, pickup, ticket])
    expect(buildPlan(group).sections.find((section) => section.title === 'Confirmed arrangements')).toBeUndefined()
    expect(words(group)).not.toContain('Pickup is planned for 9 AM')
    expect(words(group)).not.toContain('Buy the ticket')
  })

  it('keeps a short recap without silently dropping a constraint or unresolved impact', () => {
    const group = state(Array.from({ length: 20 }, (_, i) => decision(String(i), 'agreed', `Confirmed item ${i}.`)))
    group.decisions.push(decision('car', 'reopened', "I'll bring the car on Monday."))
    group.messages = [{ id: 'wheelchair', memberId: 'arjun', kind: 'constraint', status: 'posted', language: 'en', text: 'She needs a wheelchair.', translations: {}, hasAudio: false, createdAt: '2026-11-29T06:05:00Z' }]
    expect(words(group)).toContain('needs a wheelchair')
    expect(words(group)).toContain('still needs to decide transport')
    expect(words(group)).toContain('More current details')
    expect(words(group).length).toBeLessThan(1000)
  })
})

describe('updates limited to the absence interval', () => {
  const text = (recap: ReturnType<typeof buildPlan>) => recap.parts.map((part) => part.text).join(' ')
  const posted = (id: string, kind: 'constraint' | 'change' = 'constraint', message = 'She needs a wheelchair.') => ({ id, memberId: 'arjun', status: 'posted' as const, kind, language: 'en' as const, text: message, translations: {}, hasAudio: false, createdAt: '2026-11-29T07:00:00Z' })

  it('speaks only a missed cancellation and its impact, without replaying the unchanged plan', () => {
    const before = state([decision('appointment', 'agreed', "Let's book the appointment for Monday."), decision('car', 'agreed', "I'll bring the car on Monday."), decision('pickup', 'agreed', "Let's pick her up at 9 AM."), decision('companion', 'open', "I'll accompany her.")])
    before.messages = [posted('old-constraint')]
    const previous = planSnapshot(before)
    const after = structuredClone(before)
    after.decisions[1] = decision('car', 'reopened', "I'll bring the car on Monday.", 2)
    after.decisions[1]!.versions[0]!.reason = "I can't bring the car."
    after.decisions[2] = { ...decision('pickup', 'reopened', "Let's pick her up at 9 AM.", 2), dependsOn: ['car'] }
    after.messages.push({ ...posted('change', 'change', "I can't bring the car."), decisionId: 'car' })
    const recap = buildPlan(after, previous)
    expect(recap.hasUpdates).toBe(true)
    expect(text(recap)).toContain('Arjun said they can no longer bring the car')
    expect(text(recap)).toContain('transport and pickup time')
    expect(text(recap)).not.toMatch(/appointment|Monday|9 AM|accompany|wheelchair|Here is the plan/)
    expect(recap.fullParts.map((part) => part.text).join(' ')).toContain('appointment on Monday')
  })

  it('reports only a newly agreed replacement, without replaying the old cancellation', () => {
    const before = state([decision('appointment', 'agreed', "Let's book the appointment for Monday."), decision('car', 'reopened', "I'll bring the car on Monday.", 2)])
    before.messages = [{ ...posted('old-change', 'change', "I can't bring the car."), decisionId: 'car' }]
    const after = structuredClone(before)
    after.decisions[1] = decision('car', 'agreed', "Let's book a taxi for Monday.", 3)
    const spoken = text(buildPlan(after, planSnapshot(before)))
    expect(spoken).toContain('agreed to book a taxi for Monday')
    expect(spoken).not.toMatch(/appointment|no longer bring|Here is the plan/)
  })

  it('marks an unchanged return as having no important updates, keeping the full plan optional', () => {
    const group = state([decision('appointment', 'agreed', "Let's book the appointment for Monday.")])
    const recap = buildPlan(group, planSnapshot(group))
    expect(recap.hasUpdates).toBe(false)
    expect(text(recap)).toBe('No important plan changes while you were away.')
    expect(recap.fullParts.map((part) => part.text).join(' ')).toContain('appointment')
  })

  it('includes newly posted constraints and ignores old or repeated ones', () => {
    const group = state([])
    group.messages = [posted('old', 'constraint', 'Only after lunch.')]
    const previous = planSnapshot(group)
    group.messages.push(posted('new'))
    expect(text(buildPlan(group, previous))).toContain('needs a wheelchair')
    expect(text(buildPlan(group, previous))).not.toContain('after lunch')
    const seen = planSnapshot(group)
    group.messages.push(posted('repeated'))
    expect(buildPlan(group, seen).hasUpdates).toBe(false)
  })

  it('detects dependency resolution even when a dependant keeps the same version and status', () => {
    const before = state([decision('car', 'reopened', "I'll bring the car on Monday.", 2), { ...decision('pickup', 'agreed', "Let's pick her up at 9 AM."), dependsOn: ['car'] }])
    const after = structuredClone(before)
    after.decisions[0] = decision('car', 'agreed', "Let's book a taxi for Monday.", 3)
    expect(text(buildPlan(after, planSnapshot(before)))).toContain('Pickup is planned for 9 AM')
  })
})
