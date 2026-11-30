import { DatabaseSync } from 'node:sqlite'
import { mkdir, readFile, copyFile, access, chmod } from 'node:fs/promises'
import { resolve, join } from 'node:path'

// Both operations create a new directory; existing installations are never overwritten.
const [mode, input, output] = process.argv.slice(2)
if (!['backup','restore'].includes(mode) || !input || !output) throw new Error('Usage: node scripts/data.mjs backup|restore SOURCE_DIR NEW_DESTINATION_DIR')
const source = resolve(input), destination = resolve(output)
let pid
try { pid = Number(await readFile(join(source,'server.lock'),'utf8')) } catch { /* No live server lock. */ }
if (pid) {
  let running = false
  try { process.kill(pid,0); running = true } catch (error) { if (error.code !== 'ESRCH') throw error }
  if (running) throw new Error('Stop the server before copying its data directory')
}
await access(join(source,'common-ground.db'))
const db = new DatabaseSync(join(source,'common-ground.db'),{readOnly:true})
try {
  if (db.prepare('pragma integrity_check').get().integrity_check !== 'ok') throw new Error('Database integrity check failed')
  const ids = db.prepare('select id from messages where has_audio = 1').all().map((row) => row.id)
  if (ids.some((id) => !/^[a-zA-Z0-9_-]+$/.test(id))) throw new Error('Invalid recording name in database')
  // Verify every referenced recording before creating the destination.
  for (const id of ids) await access(join(source,'audio',`${id}.wav`))
  await mkdir(destination,{mode:0o700}) // Fails safely if the destination already exists.
  db.prepare('vacuum into ?').run(join(destination,'common-ground.db'))
  await chmod(join(destination,'common-ground.db'),0o600)
  await mkdir(join(destination,'audio'),{mode:0o700})
  for (const id of ids) await copyFile(join(source,'audio',`${id}.wav`),join(destination,'audio',`${id}.wav`))
  console.log(`${mode === 'backup' ? 'Backup' : 'Restore'} complete: ${ids.length} recordings. Keep this directory private; it contains accounts and shared conversations.`)
} finally { db.close() }
