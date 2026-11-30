import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {LEGACY_EXPIRY_DELTA} from './pilot.mjs';
import {pilotPool,pilotTransaction} from './pilot-postgres.mjs';

export async function migratePilot(path,url) {
 if(!path||!url)throw new Error('Configure PILOT_DB et PILOT_DATABASE_URL ou DATABASE_URL.');
 const source=new DatabaseSync(path,{readOnly:true});
 let invitations,sessions,usage;
 try {
  source.exec('BEGIN');
  const legacy=source.prepare('PRAGMA user_version').get().user_version===0;
  invitations=source.prepare(`
   SELECT id,label,code_hash,expires-? AS expires,revoked,calls,audio_seconds,voice_characters
    FROM invitations
  `).all(legacy?LEGACY_EXPIRY_DELTA:0);
  sessions=source.prepare('SELECT token_hash,account,expires FROM sessions').all();
  const hasUsage=source.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='provider_usage'").get();
  usage=hasUsage&&source.prepare('SELECT llm_calls,elevenlabs_credits FROM provider_usage WHERE id=1').get();
 } finally {
  source.close();
 }
 const pool=await pilotPool(url);
 try {
  return await pilotTransaction(pool,async client=>{
   const migration=await client.query("INSERT INTO pilot_migrations VALUES ('sqlite-cutover') ON CONFLICT DO NOTHING");
   if(!migration.rowCount)return 0;
   for(const row of invitations) {
    await client.query(`
     INSERT INTO pilot_invitations (id,label,code_hash,expires,revoked,calls,audio_seconds,voice_characters)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    `,[row.id,row.label,row.code_hash,row.expires,row.revoked,row.calls,row.audio_seconds,row.voice_characters]);
   }
   for(const row of sessions) {
    await client.query('INSERT INTO pilot_sessions (token_hash,account,expires) VALUES ($1,$2,$3)',
                       [row.token_hash,row.account,row.expires]);
   }
   if(usage) {
    await client.query(`
     UPDATE pilot_provider_usage
      SET llm_calls=llm_calls+$1,elevenlabs_credits=elevenlabs_credits+$2
      WHERE id=1
    `,[usage.llm_calls,usage.elevenlabs_credits]);
   }
   return invitations.length;
  });
 } finally {
  await pool.end();
 }
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
 try {
  try { process.loadEnvFile('.env.local'); } catch(cause) { if(cause.code!=='ENOENT')throw cause; }
  const {PILOT_DB,PILOT_DATABASE_URL,DATABASE_URL}=process.env;
  const count=await migratePilot(PILOT_DB,PILOT_DATABASE_URL||DATABASE_URL);
  console.log(count+' invitation(s) migrée(s).');
 } catch(cause) {
  console.error(cause.message);
  process.exitCode=1;
 }
}
