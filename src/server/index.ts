import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createApp } from './app'
import { openDatabase } from './db'

if (existsSync('.env')) process.loadEnvFile('.env')

const port = Number(process.env.PORT) || 3000
const host = process.env.HOST || '0.0.0.0'
const dataDir = resolve(process.env.DATA_DIR || 'data')
const publicBaseUrl = process.env.PUBLIC_BASE_URL?.startsWith('https://')
  ? process.env.PUBLIC_BASE_URL
  : undefined

const db = openDatabase(join(dataDir, 'common-ground.db'))
const { app, service } = await createApp({
  db,
  dataDir,
  publicBaseUrl,
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  sarvamApiKey: process.env.SARVAM_API_KEY,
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
