import type { Language } from '../engine/types'
import type { Translations } from '../shared/api'
import { phrasebook } from '../demo/family'
import { llmTranslate } from './llm'

function phraseKey(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ')
}

export async function translate(text: string, from: Language, targets: Language[], apiKey?: string): Promise<Translations> {
  const source = text.trim()
  const result: Translations = {}
  if (!source) return result
  const key = phraseKey(source)
  const match = phrasebook.find((entry) => Object.values(entry).some((value) => typeof value === 'string' && phraseKey(value) === key))
  for (const target of [...new Set(targets)]) {
    if (target === from) continue
    const phraseTranslation = match?.[target]
    if (phraseTranslation?.trim() && phraseKey(phraseTranslation) !== key) result[target] = phraseTranslation
  }
  const missing = [...new Set(targets)].filter((target) => target !== from && !result[target])
  if (apiKey?.trim() && missing.length) {
    try {
      const generated = await llmTranslate(source.slice(0, 2000), from, missing, apiKey)
      for (const target of missing) {
        const value = generated[target]?.trim()
        if (value && phraseKey(value) !== key) result[target] = value
      }
    } catch {
      return result
    }
  }
  return result
}
