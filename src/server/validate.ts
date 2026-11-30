import { LANGUAGES, type ConfirmBody, type IntentKind, type Language } from '../shared/api'
import { badRequest } from './errors'

type Body = Record<string, unknown>

const KINDS: IntentKind[] = [
  'proposal',
  'commitment',
  'question',
  'constraint',
  'agree',
  'object',
  'change',
  'chat',
]

export function asBody(value: unknown): Body {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw badRequest('Invalid request')
  }
  return value as Body
}

export function text(body: Body, key: string, max: number): string {
  const value = body[key]
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw badRequest(`Invalid ${key}`)
  }
  return value.trim()
}

export function optionalText(body: Body, key: string, max: number): string | undefined {
  const value = body[key]
  if (value === undefined || value === null || value === '') return undefined
  return text(body, key, max)
}

export function language(body: Body, key = 'language'): Language {
  const value = body[key]
  if (!LANGUAGES.includes(value as Language)) throw badRequest('Invalid language')
  return value as Language
}

export function phone(body: Body): string | undefined {
  const value = optionalText(body, 'phone', 24)?.replace(/[\s()-]/g, '')
  if (value && !/^\+[1-9]\d{7,14}$/.test(value)) {
    throw badRequest('Use a phone number with its country code, such as +91')
  }
  return value
}

export function flag(body: Body, key: string): boolean {
  return body[key] === true
}

export function ids(body: Body, key: string): string[] {
  const value = body[key]
  if (!Array.isArray(value) || value.length > 100 || value.some((id) => typeof id !== 'string')) {
    throw badRequest(`Invalid ${key}`)
  }
  return [...new Set(value as string[])]
}

export function confirmation(value: unknown): ConfirmBody {
  const body = asBody(value)
  if (!KINDS.includes(body.kind as IntentKind)) throw badRequest('Invalid kind')
  return {
    kind: body.kind as IntentKind,
    text: text(body, 'text', 2000),
    affectedMemberIds: ids(body, 'affectedMemberIds'),
    dependsOn: ids(body, 'dependsOn'),
    targetDecisionId: optionalText(body, 'targetDecisionId', 64),
  }
}

export function choice(value: unknown): 'agree' | 'object' {
  if (value !== 'agree' && value !== 'object') throw badRequest('Invalid choice')
  return value
}

export function versionNumber(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1) throw badRequest('Invalid version')
  return value as number
}

// Empty removes the group's key. Anything else must look like one printable token; the value is never echoed.
export function sarvamKey(body: Body): string {
  const value = body.sarvamApiKey
  if (typeof value !== 'string' || value.length > 512) throw badRequest('Enter a valid Sarvam API key')
  const key = value.trim()
  if (!key) return ''
  if (!/^[\x21-\x7e]{8,256}$/.test(key)) throw badRequest('Enter a valid Sarvam API key')
  return key
}
