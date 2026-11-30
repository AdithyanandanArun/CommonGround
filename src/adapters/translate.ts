import type { Language } from '../engine/types'
import type { Translations } from '../shared/api'
import { phrasebook } from '../demo/family'
import { llmTranslate } from './llm'
import { aiConfig, type AiConfig } from './interpreter'
import { translateWithOpenRouter } from './openrouter'

function phraseKey(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ')
}

export async function translate(text: string, from: Language, targets: Language[], ai?: AiConfig | string): Promise<Translations> {
  const { openrouter, anthropicApiKey } = aiConfig(ai)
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
  const record = (generated: Translations, wanted: Language[]) => {
    for (const target of wanted) {
      const value = generated[target]?.trim()
      if (value && phraseKey(value) !== key) result[target] = value
    }
  }
  const missing = () => [...new Set(targets)].filter((target) => target !== from && !result[target])
  if (openrouter?.apiKey.trim() && missing().length) {
    try {
      const wanted = missing()
      record(await translateWithOpenRouter(source.slice(0, 2000), from, wanted, openrouter), wanted)
    } catch {
      // Fall through to the next provider.
    }
  }
  if (anthropicApiKey?.trim() && missing().length) {
    try {
      const wanted = missing()
      record(await llmTranslate(source.slice(0, 2000), from, wanted, anthropicApiKey), wanted)
    } catch {
      return result
    }
  }
  return result
}
