import type { Language } from '../engine/types'
import type { Translations } from '../shared/api'
import { translateWithOpenRouter, type OpenRouterConfig } from './openrouter'

export async function translate(
  text: string,
  from: Language,
  targets: Language[],
  config: OpenRouterConfig | undefined,
): Promise<Translations> {
  const wanted = [...new Set(targets)].filter((target) => target !== from)
  if (!config || !text.trim() || wanted.length === 0) return {}
  try {
    return await translateWithOpenRouter(text.trim(), from, wanted, config)
  } catch {
    return {}
  }
}
