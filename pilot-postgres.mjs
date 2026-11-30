import pg from 'pg';
import {digest,error,LIMITS,newInvite,now,pilotUsage,secret,SESSION_SECONDS,validSecret} from './pilot.mjs';

export async function pilotTransaction(pool,work) {
 const client=await pool.connect();
 let discard=false;
 try {
  await client.query('BEGIN');
  const result=await work(client);
  await client.query('COMMIT');
  return result;
 } catch(cause) {
  try { await client.query('ROLLBACK'); } catch { discard=true; }
  throw cause;
 } finally {
  client.release(discard);
 }
}

export async function pilotPool(connectionString) {
 const pool=new pg.Pool({connectionString,max:4,connectionTimeoutMillis:5000,allowExitOnIdle:true});
 pool.on('error',()=>{});
 try {
  await pilotTransaction(pool,async client=>{
   // Cold starts can run concurrently on multiple Vercel instances.
   await client.query("SELECT pg_advisory_xact_lock(320624,1)");
   await client.query(`
    CREATE TABLE IF NOT EXISTS pilot_invitations (
     id TEXT PRIMARY KEY, label TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE,
     expires BIGINT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
     calls INTEGER NOT NULL DEFAULT 0, audio_seconds INTEGER NOT NULL DEFAULT 0,
     voice_characters INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS pilot_sessions (
     token_hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES pilot_invitations(id), expires BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pilot_login_attempts (
     minute BIGINT PRIMARY KEY, attempts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pilot_provider_usage (
     id INTEGER PRIMARY KEY CHECK(id=1), llm_calls BIGINT NOT NULL, elevenlabs_credits BIGINT NOT NULL
    );
    INSERT INTO pilot_provider_usage VALUES (1,0,0) ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS pilot_migrations (name TEXT PRIMARY KEY);
   `);
  });
  return pool;
 } catch (cause) {
  await pool.end();
  throw cause;
 }
}

export async function openPilotPostgres(url,{llmCalls=0,elevenLabsCredits=0}={}) {
 const pool=await pilotPool(url);
 async function account(token,db=pool) {
  if(!validSecret(token))return null;
  const result=await db.query(`
   SELECT s.account FROM pilot_sessions s JOIN pilot_invitations i ON i.id=s.account
    WHERE s.token_hash=$1 AND s.expires>$2 AND i.expires>$2 AND i.revoked=0
  `,[digest(token),now()]);
  return result.rows[0]?.account??null;
 }
 return {
  close:()=>pool.end(),
  account:token=>account(token),
  async createInvite(label) {
   const {id,code,label:normalized,expires}=newInvite(label);
   await pool.query('INSERT INTO pilot_invitations (id,label,code_hash,expires) VALUES ($1,$2,$3,$4)',
                    [id,normalized,digest(code),expires]);
   return {id,code};
  },
  async list() {
   const {rows}=await pool.query(`
    SELECT id,label,expires,revoked,calls,audio_seconds,voice_characters
     FROM pilot_invitations ORDER BY expires,id
   `);
   return rows.map(row=>({...row,expires:Number(row.expires)}));
  },
  async revoke(id) {
   return (await pool.query('UPDATE pilot_invitations SET revoked=1 WHERE id=$1 AND revoked=0',[id])).rowCount===1;
  },
  async login(code) {
   const time=now(),minute=Math.floor(time/60);
   const attempt=await pool.query(`
    INSERT INTO pilot_login_attempts VALUES ($1,1)
     ON CONFLICT(minute) DO UPDATE SET attempts=pilot_login_attempts.attempts+1
     WHERE pilot_login_attempts.attempts<60
   `,[minute]);
   if(!attempt.rowCount)throw error('Trop de tentatives. Réessaie dans une minute.',429);
   await pool.query('DELETE FROM pilot_login_attempts WHERE minute<$1',[minute]);
   if(!validSecret(code))return null;
   await pool.query('DELETE FROM pilot_sessions WHERE expires<=$1',[time]);
   const token=secret();
   const session=await pool.query(`
    INSERT INTO pilot_sessions (token_hash,account,expires)
    SELECT $1,id,least(expires,$2) FROM pilot_invitations
     WHERE code_hash=$3 AND revoked=0 AND expires>$4
   `,[digest(token),time+SESSION_SECONDS,digest(code),time]);
   return session.rowCount?token:null;
  },
  async logout(token) {
   if(validSecret(token))await pool.query('DELETE FROM pilot_sessions WHERE token_hash=$1',[digest(token)]);
  },
  async consume(token,usage) {
   if(!validSecret(token))throw error('Connecte-toi pour continuer.',401);
   const [audioSeconds,voiceCharacters,callCount,creditCount]=pilotUsage(usage);
   await pilotTransaction(pool,async client=>{
    const charge=await client.query(`
     UPDATE pilot_invitations
      SET calls=calls+1,audio_seconds=audio_seconds+$1::bigint,voice_characters=voice_characters+$2::bigint
      WHERE id=(SELECT account FROM pilot_sessions WHERE token_hash=$3 AND expires>$4)
        AND revoked=0 AND expires>$4 AND calls<$5
        AND audio_seconds+$1::bigint<=$6 AND voice_characters+$2::bigint<=$7
    `,[audioSeconds,voiceCharacters,digest(token),now(),LIMITS.calls,LIMITS.audioSeconds,LIMITS.voiceCharacters]);
    if(!charge.rowCount) {
     if(!await account(token,client))throw error('Connecte-toi pour continuer.',401);
     throw error('Ton quota du pilote est atteint.',429);
    }
    if(callCount||creditCount) {
     const reserved=await client.query(`
      UPDATE pilot_provider_usage
       SET llm_calls=llm_calls+$1,elevenlabs_credits=elevenlabs_credits+$2
       WHERE id=1 AND llm_calls+$1<=$3 AND elevenlabs_credits+$2<=$4
     `,[callCount,creditCount,llmCalls,elevenLabsCredits]);
     if(!reserved.rowCount)throw error('Le budget du pilote est atteint.',429);
    }
   });
  }
 };
}
