import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// Group-owned Sarvam keys are sealed at rest with AES-256-GCM. The server's GROUP_KEYS_ENCRYPTION_KEY is
// the only way to open them. Each value gets a fresh IV, and the group and setting name are authenticated,
// so a sealed value copied to another group does not open.

const SEALED = 'enc:v1:'

// Absent means group keys are disabled and the server key behaves exactly as before. Present but malformed
// stops startup, so a half-configured key store never runs silently.
export function groupKeysKeyFromEnv(value: string | undefined): Buffer | undefined {
  const raw = value?.trim()
  if (!raw) return undefined
  const key = /^[A-Za-z0-9+/]+={0,2}$/.test(raw) ? Buffer.from(raw, 'base64') : Buffer.alloc(0)
  if (key.length !== 32) throw new Error('GROUP_KEYS_ENCRYPTION_KEY must be 32 random bytes encoded as base64')
  return key
}

export function createSecretBox(key: Buffer) {
  if (key.length !== 32) throw new Error('The group key encryption key must be 32 bytes')
  const aad = (groupId: string, setting: string) => Buffer.from(`common-ground:group-key:v1:${groupId}:${setting}`)
  return {
    seal(groupId: string, setting: string, value: string): string {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(aad(groupId, setting))
      const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return `${SEALED}${[iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.')}`
    },
    // Returns undefined for anything that does not open. Callers must treat that as "unusable", never as
    // permission to use another key.
    open(groupId: string, setting: string, stored: string): string | undefined {
      if (!stored.startsWith(SEALED)) return undefined
      try {
        const [iv, tag, body] = stored.slice(SEALED.length).split('.').map((part) => Buffer.from(part, 'base64url'))
        if (!iv || !tag || !body || iv.length !== 12 || tag.length !== 16) return undefined
        const decipher = createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAAD(aad(groupId, setting))
        decipher.setAuthTag(tag)
        return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
      } catch {
        return undefined
      }
    },
  }
}
