import type { Decision } from './types'

export function findAffected(decisions: Decision[], changedId: string): string[] {
  const affected = new Set([changedId])
  const queue = [changedId]

  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const decision of decisions) {
      if (decision.dependsOn.includes(current) && !affected.has(decision.id)) {
        affected.add(decision.id)
        queue.push(decision.id)
      }
    }
  }

  return [...affected]
}

export function wouldCreateCycle(decisions: Decision[], fromId: string, toId: string): boolean {
  return findAffected(decisions, fromId).includes(toId)
}

export function addDependency(decisions: Decision[], fromId: string, toId: string): Decision[] {
  for (const id of [fromId, toId]) {
    if (!decisions.some((decision) => decision.id === id)) {
      throw new Error(`Decision ${id} not found`)
    }
  }
  if (wouldCreateCycle(decisions, fromId, toId)) {
    throw new Error('This dependency would create a cycle')
  }

  return decisions.map((decision) => {
    if (decision.id !== fromId || decision.dependsOn.includes(toId)) return decision
    return { ...decision, dependsOn: [...decision.dependsOn, toId] }
  })
}

export function dependenciesSettled(decision: Decision, decisions: Decision[]): boolean {
  return decision.dependsOn.every(
    (id) => decisions.find((candidate) => candidate.id === id)?.status === 'agreed',
  )
}
