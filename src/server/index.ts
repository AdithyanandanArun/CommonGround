import { existsSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createApp } from './app'
import { openDatabase } from './db'
import { groupKeysKeyFromEnv } from './group-keys'

if (existsSync('.env')) process.loadEnvFile('.env')

const port = Number(process.env.PORT) || 3000
const host = process.env.HOST || '0.0.0.0'
const dataDir = resolve(process.env.DATA_DIR || 'data')
const publicBaseUrl = process.env.PUBLIC_BASE_URL?.startsWith('https://')
  ? process.env.PUBLIC_BASE_URL
  : undefined

const lockPath = join(dataDir,'server.lock')
if (existsSync(lockPath)) {
  const pid = Number(readFileSync(lockPath,'utf8'))
  let alive = false
  try { process.kill(pid,0); alive = true } catch { /* Old lock after a crash. */ }
  if (alive) throw new Error('Another Common Ground server is using this data directory')
}
const retentionDays = Number(process.env.RECORDING_RETENTION_DAYS ?? 30)
if (!Number.isInteger(retentionDays) || retentionDays < 0) throw new Error('RECORDING_RETENTION_DAYS must be a non-negative integer')
const db = openDatabase(join(dataDir, 'common-ground.db'))
const { app, service } = await createApp({
  db,
  dataDir,
  publicBaseUrl,
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  sarvamApiKey: process.env.SARVAM_API_KEY,
  groupKeysEncryptionKey: groupKeysKeyFromEnv(process.env.GROUP_KEYS_ENCRYPTION_KEY),
  webDir: 'dist/web',
  testingMode: process.env.LOCAL_TESTING === 'true',
  allowLegacyAccess: process.env.LOCAL_TESTING === 'true',
  recordingRetentionDays: retentionDays,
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
  try { unlinkSync(lockPath) } catch { /* Already cleaned up. */ }
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)

await app.listen({ port, host })
writeFileSync(lockPath,String(process.pid))
console.log(`Common Ground is running on port ${port}`)
