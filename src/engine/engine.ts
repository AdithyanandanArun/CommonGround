import { castvote, hasMajority } from './consensus'
import { dependenciesSettled, findAffected } from './dependencies'
import type { Acknowledgement, Decision, DecisionVersion, Member, Proposal } from './types'

export function currentVersion(decision: Decision): DecisionVersion {
  const version = decision.versions.at(-1)
  if (!version) throw new Error(`Decision ${decision.id} has no versions`)
  return version
}

export function findDecision(decisions: Decision[], id: string): Decision {
  const decision = decisions.find((candidate) => candidate.id === id)
  if (!decision) throw new Error(`Decision ${id} not found`)
  return decision
}

function replaceCurrent(decision: Decision, version: DecisionVersion): Decision {
  return { ...decision, versions: [...decision.versions.slice(0, -1), version] }
}

function replaceDecision(decisions: Decision[], updated: Decision): Decision[] {
  return decisions.map((decision) => (decision.id === updated.id ? updated : decision))
}

function assertActive(decision: Decision): void {
  if (decision.status === 'withdrawn') throw new Error(`Decision ${decision.id} was withdrawn`)
}

function nextVersion(decision: Decision, text: string, reason: string, at: string): DecisionVersion {
  const previous = currentVersion(decision)
  return {
    ...previous,
    number: previous.number + 1,
    text,
    votes: [],
    acknowledgements: [],
    createdAt: at,
    reason,
  }
}

export function propose(proposal: Proposal, eligibleMemberIds: string[]): Decision {
  const version = castvote(
    {
      number: 1,
      text: proposal.text,
      eligibleMemberIds: [...eligibleMemberIds],
      affectedMemberIds: [...proposal.affectedMemberIds],
      votes: [],
      acknowledgements: [],
      createdAt: proposal.createdAt,
    },
    { memberId: proposal.proposerId, choice: 'agree', at: proposal.createdAt },
  )

  return {
    id: proposal.id,
    groupId: proposal.groupId,
    status: hasMajority(version) ? 'agreed' : 'open',
    versions: [version],
    dependsOn: [],
  }
}

export function agree(decision: Decision, memberId: string, at: string): Decision {
  assertActive(decision)
  const version = castvote(currentVersion(decision), { memberId, choice: 'agree', at })
  const updated = replaceCurrent(decision, version)
  return hasMajority(version) ? { ...updated, status: 'agreed' } : updated
}

// `spokenReason` is only passed for confirmed objections. It is kept on the vote and,
// when the objection reopens the decision, becomes the new version's reason.
export function object(
  decisions: Decision[],
  decisionId: string,
  memberId: string,
  at: string,
  spokenReason?: string,
): Decision[] {
  const decision = findDecision(decisions, decisionId)
  assertActive(decision)
  const version = castvote(currentVersion(decision), {
    memberId,
    choice: 'object',
    at,
    ...(spokenReason ? { reason: spokenReason } : {}),
  })
  const next = replaceDecision(decisions, replaceCurrent(decision, version))

  if (decision.status === 'agreed' && !hasMajority(version)) {
    return reopen(next, decisionId, version.text, spokenReason ?? 'objection', at)
  }
  return next
}

export function acknowledge(
  decision: Decision,
  versionNumber: number,
  acknowledgement: Acknowledgement,
): Decision {
  const version = currentVersion(decision)
  if (decision.status !== 'agreed' || version.number !== versionNumber) return decision
  if (!version.eligibleMemberIds.includes(acknowledgement.memberId)) {
    throw new Error(`Member ${acknowledgement.memberId} cannot acknowledge this decision`)
  }
  if (version.acknowledgements.some((entry) => entry.memberId === acknowledgement.memberId)) {
    return decision
  }
  return replaceCurrent(decision, {
    ...version,
    acknowledgements: [...version.acknowledgements, acknowledgement],
  })
}

export function reopen(
  decisions: Decision[],
  changedId: string,
  newText: string,
  reason: string,
  at: string,
): Decision[] {
  assertActive(findDecision(decisions, changedId))
  const affected = findAffected(decisions, changedId)

  return decisions.map((decision) => {
    if (!affected.includes(decision.id) || decision.status === 'withdrawn') return decision
    const text = decision.id === changedId ? newText : currentVersion(decision).text
    return {
      ...decision,
      status: 'reopened',
      versions: [...decision.versions, nextVersion(decision, text, reason, at)],
    }
  })
}

export function revise(
  decisions: Decision[],
  proposal: Proposal,
  eligibleMemberIds: string[],
  reason: string,
): Decision[] {
  const reopened = reopen(decisions, proposal.id, proposal.text, reason, proposal.createdAt)
  const decision = findDecision(reopened, proposal.id)
  const revised = replaceCurrent(decision, {
    ...currentVersion(decision),
    eligibleMemberIds: [...eligibleMemberIds],
    affectedMemberIds: [...proposal.affectedMemberIds],
  })
  return replaceDecision(reopened, agree(revised, proposal.proposerId, proposal.createdAt))
}

export function withdraw(
  decisions: Decision[],
  decisionId: string,
  reason: string,
  at: string,
): Decision[] {
  const decision = findDecision(decisions, decisionId)
  assertActive(decision)
  const reopened = reopen(decisions, decisionId, currentVersion(decision).text, reason, at)
  return replaceDecision(reopened, { ...decision, status: 'withdrawn' })
}

export function unacknowledgedMemberIds(decision: Decision): string[] {
  if (decision.status !== 'agreed') return []
  const version = currentVersion(decision)
  const heard = new Set(version.acknowledgements.map((entry) => entry.memberId))
  return version.eligibleMemberIds.filter((id) => !heard.has(id))
}

export function membersToCall(
  decision: Decision,
  members: Member[],
  decisions: Decision[],
): Member[] {
  if (decision.status !== 'agreed' || !dependenciesSettled(decision, decisions)) return []
  const affected = currentVersion(decision).affectedMemberIds
  const unheard = unacknowledgedMemberIds(decision)

  return members.filter(
    (member) =>
      member.callOpptIn &&
      Boolean(member.phone) &&
      affected.includes(member.id) &&
      unheard.includes(member.id),
  )
}
