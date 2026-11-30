import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {it,expect} from 'vitest'
import {openDatabase} from './db'

it('backs up and restores SQLite plus recordings, refusing live sources and existing destinations', () => {
  const root = mkdtempSync(join(tmpdir(),'cg-data-test-'))
  try {
    const source = join(root,'source'), backup = join(root,'backup'), restored = join(root,'restored')
    const db = openDatabase(join(source,'common-ground.db'))
    db.exec("insert into groups values ('g','Group','invite',0,'now',null,0); insert into members values ('m','g','Member','en',null,0,1,'now','profile',1); insert into messages values ('audio-id','g','m','posted','chat','en','Hello',1,null,'now')")
    db.close(); mkdirSync(join(source,'audio')); writeFileSync(join(source,'audio','audio-id.wav'),'fixture recording')
    const run = (mode:string,from:string,to:string) => spawnSync(process.execPath,[resolve('scripts/data.mjs'),mode,from,to],{encoding:'utf8'})
    writeFileSync(join(source,'server.lock'),String(process.pid))
    expect(run('backup',source,backup).status).not.toBe(0)
    rmSync(join(source,'server.lock'))
    expect(run('backup',source,backup).status).toBe(0)
    expect(run('backup',source,backup).status).not.toBe(0)
    expect(run('restore',backup,restored).status).toBe(0)
    const recovered = openDatabase(join(restored,'common-ground.db'))
    expect(recovered.prepare('select text from messages').get()?.text).toBe('Hello')
    recovered.close()
    expect(readFileSync(join(restored,'audio','audio-id.wav'),'utf8')).toBe('fixture recording')
  } finally {rmSync(root,{recursive:true,force:true})}
})
