import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isE164 } from '../calls/vobiz'
import { publicAuthFromEnv } from './access'
import { createApp } from './app'
import { openDatabase } from './db'

if (existsSync('.env')) process.loadEnvFile('.env')

const port = Number(process.env.PORT) || 3000
const host = process.env.HOST || '0.0.0.0'
const dataDir = resolve(process.env.DATA_DIR || 'data')
const publicBaseUrl = process.env.PUBLIC_BASE_URL?.startsWith('https://')
  ? process.env.PUBLIC_BASE_URL
  : undefined

// Inbound dial-in is enabled only when the number, the auth token that signs callbacks, and an
// https PUBLIC_BASE_URL are all present. Supplier credentials stay server-side and are never returned.
const inboundNumber = process.env.VOBIZ_INBOUND_NUMBER?.trim() ?? ''
const inboundAuthToken = process.env.VOBIZ_AUTH_TOKEN?.trim() ?? ''
const vobizInbound = inboundNumber && inboundAuthToken && publicBaseUrl
  ? (isE164(inboundNumber) ? { number: inboundNumber, authToken: inboundAuthToken } : undefined)
  : undefined
if (inboundNumber && !vobizInbound) {
  console.warn('Vobiz dial-in is disabled: check VOBIZ_INBOUND_NUMBER (E.164), VOBIZ_AUTH_TOKEN and PUBLIC_BASE_URL')
}

// Public sign-up (PUBLIC_SIGNUP=true) needs SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and GROUP_KEYS_ENCRYPTION_KEY,
// and stops the server from starting without them. In that mode the team-wide SARVAM_API_KEY, ANTHROPIC_API_KEY
// and the shared Vobiz dial-in line are never used: each group brings its own keys.
const publicAuth = publicAuthFromEnv(process.env)
if (publicAuth) {
  const ignored = ['SARVAM_API_KEY', 'ANTHROPIC_API_KEY', 'VOBIZ_INBOUND_NUMBER', 'VOBIZ_AUTH_TOKEN'].filter((name) => process.env[name]?.trim())
  if (ignored.length) console.warn(`Public mode ignores ${ignored.join(', ')}`)
}

const db = openDatabase(join(dataDir, 'common-ground.db'))
const { app, service } = await createApp({
  db,
  dataDir,
  publicBaseUrl,
  publicAuth,
  vobizInbound: publicAuth ? undefined : vobizInbound,
  anthropicApiKey: publicAuth ? undefined : process.env.ANTHROPIC_API_KEY,
  sarvamApiKey: publicAuth ? undefined : process.env.SARVAM_API_KEY,
  webDir: 'dist/web',
  trustProxy: process.env.TRUST_PROXY === 'true',
})

let ticking = false
const ticker = setInterval(async () => {
  if (ticking) return
  ticking = true
  try {
    await service.tick()
  } catch (error) {
    console.error(error)
  } finally {
    ticking = false
  }
}, 1000)

const clean = () => service.cleanup().catch(console.error)
const cleaner = setInterval(clean, 60 * 60 * 1000)
void clean()

const stop = async () => {
  clearInterval(ticker)
  clearInterval(cleaner)
  await app.close()
  db.close()
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)

await app.listen({ port, host })
console.log(`Common Ground is running on port ${port}`)
