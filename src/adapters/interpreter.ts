import type { DecisionStatus, Language } from '../engine/types'
import type { Suggestion } from '../shared/api'
import { suggestWithOpenRouter, type OpenRouterConfig } from './openrouter'

export type InterpretInput = {
  text: string
  language: Language
  speakerId: string
  members: { id: string; name: string }[]
  decisions: {
    id: string
    text: string
    status: DecisionStatus
    affectedMemberIds: string[]
  }[]
}

export function manualSuggestion(text: string): Suggestion {
  return { kind: 'chat', text: text.trim(), affectedMemberIds: [], dependsOn: [], source: 'manual' }
}

export async function interpret(
  input: InterpretInput,
  config: OpenRouterConfig | undefined,
): Promise<Suggestion> {
  if (!config) return manualSuggestion(input.text)
  try {
    return (await suggestWithOpenRouter(input, config)) ?? manualSuggestion(input.text)
  } catch {
    return manualSuggestion(input.text)
  }
}
