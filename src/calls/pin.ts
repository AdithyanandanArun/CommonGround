import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

export const DIAL_IN_PIN_DIGITS = 8

const PIN_SHAPE = new RegExp(`^\\d{${DIAL_IN_PIN_DIGITS}}$`)

export function generatePin(): string {
  return String(randomInt(0, 10 ** DIAL_IN_PIN_DIGITS)).padStart(DIAL_IN_PIN_DIGITS, '0')
}

export function isPinShape(value: string): boolean {
  return PIN_SHAPE.test(value)
}

export function newPinSalt(): string {
  return randomBytes(16).toString('hex')
}

// Only a salted digest is stored, so a database read does not reveal a usable PIN.
export function pinDigest(salt: string, pin: string): string {
  return createHash('sha256').update(`${salt}:${pin}`).digest('hex')
}

export function pinMatches(stored: { salt: string; digest: string }, pin: string): boolean {
  if (!isPinShape(pin)) return false
  const expected = Buffer.from(stored.digest, 'hex')
  const provided = Buffer.from(pinDigest(stored.salt, pin), 'hex')
  return expected.length === provided.length && timingSafeEqual(expected, provided)
}
