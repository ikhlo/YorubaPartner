import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {closeSync, openSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

export const SESSION_SECONDS=60*60*24*15;
export const INVITE_SECONDS=SESSION_SECONDS;
export const LEGACY_EXPIRY_DELTA=60*60*24*30-INVITE_SECONDS;
export const LIMITS={calls:500,audioSeconds:1200,voiceCharacters:40000};
export const secret=()=>randomBytes(24).toString('base64url');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const validSecret=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{32}$/.test(value);
export const now=()=>Math.floor(Date.now()/1000);
export const error=(message,status)=>Object.assign(new Error(message),{status});

export function newInvite(label) {
 if(typeof label!=='string'||!label.trim()||label.length>100||/[\x00-\x1f\x7f]/.test(label))
  throw new Error('Indique un libellé entre 1 et 100 caractères.');
 return {id:randomUUID(),label:label.trim(),code:secret(),expires:now()+INVITE_SECONDS};
}

export function pilotUsage({audioSeconds=0,voiceCharacters=0,llmCalls=0,elevenLabsCredits=0}={}) {
 const values=[audioSeconds,voiceCharacters,llmCalls,elevenLabsCredits];
 if(values.some(value=>!Number.isSafeInteger(value)||value<0))
  throw new RangeError('La consommation doit utiliser des entiers positifs ou nuls.');
 return values;
}

function budgetLimit(env,name) {
 const value=env[name];
 if(value===undefined||value==='')return 0;
 const limit=Number(value);
 if(!/^\d+$/.test(value)||!Number.isSafeInteger(limit))
  throw new Error('Le plafond '+name+' doit être un entier positif ou nul.');
 return limit;
}

export async function openPilotStore(env) {
 const url=env.PILOT_DATABASE_URL||env.DATABASE_URL;
 const budget={
  llmCalls:budgetLimit(env,'PILOT_LLM_CALL_LIMIT'),
  elevenLabsCredits:budgetLimit(env,'PILOT_ELEVENLABS_CREDIT_LIMIT')
 };
 if(url) {
  const {openPilotPostgres}=await import('./pilot-postgres.mjs');
  return openPilotPostgres(url,budget);
 }
 if(env.VERCEL==='1')throw new Error('Configure PILOT_DATABASE_URL ou DATABASE_URL sur Vercel.');
 return openPilot(env.PILOT_DB,budget);
}

export function openPilot(path,{llmCalls=0,elevenLabsCredits=0}={}) {
 if(!path)throw new Error('Configure PILOT_DB avec le chemin de la base SQLite.');
 closeSync(openSync(path,'a',0o600));
 const db=new DatabaseSync(path);
 db.exec(`
  PRAGMA busy_timeout=5000;
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS invitations (
   id TEXT PRIMARY KEY, label TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE,
   expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
   calls INTEGER NOT NULL DEFAULT 0, audio_seconds INTEGER NOT NULL DEFAULT 0,
   voice_characters INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
   token_hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES invitations(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_attempts (
   minute INTEGER PRIMARY KEY, attempts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS provider_usage (
   id INTEGER PRIMARY KEY CHECK(id=1), llm_calls INTEGER NOT NULL, elevenlabs_credits INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO provider_usage VALUES (1,0,0);
  BEGIN IMMEDIATE;
 `);
 try {
  if(db.prepare('PRAGMA user_version').get().user_version===0) {
   db.prepare('UPDATE invitations SET expires=expires-?').run(LEGACY_EXPIRY_DELTA);
   db.exec('PRAGMA user_version=1');
  }
  db.exec('COMMIT');
 } catch (cause) {
  db.close();
  throw cause;
 }
 const authenticate=db.prepare(`
  SELECT s.account FROM sessions s JOIN invitations i ON i.id=s.account
   WHERE s.token_hash=? AND s.expires>? AND i.expires>? AND i.revoked=0
 `);
 function account(token) {
  if(!validSecret(token))return null;
  const time=now();
  return authenticate.get(digest(token),time,time)?.account??null;
 }
 const insertSession=db.prepare(`
  INSERT INTO sessions (token_hash,account,expires)
  SELECT ?,id,min(expires,?) FROM invitations
   WHERE code_hash=? AND revoked=0 AND expires>?
 `);
 const countAttempt=db.prepare(`
  INSERT INTO login_attempts VALUES (?,1)
  ON CONFLICT(minute) DO UPDATE SET attempts=attempts+1 WHERE attempts<60
 `);
 const charge=db.prepare(`
  UPDATE invitations SET calls=calls+1,audio_seconds=audio_seconds+?,voice_characters=voice_characters+?
   WHERE id=(SELECT account FROM sessions WHERE token_hash=? AND expires>?)
     AND revoked=0 AND expires>? AND calls<?
     AND audio_seconds+?<=? AND voice_characters+?<=?
 `);
 const chargeProviders=db.prepare(`
  UPDATE provider_usage
   SET llm_calls=llm_calls+?,elevenlabs_credits=elevenlabs_credits+?
   WHERE id=1 AND llm_calls+?<=? AND elevenlabs_credits+?<=?
 `);
 return {
  close:()=>db.close(),
  account,
  createInvite(label) {
   const {id,code,label:normalized,expires}=newInvite(label);
   db.prepare('INSERT INTO invitations (id,label,code_hash,expires) VALUES (?,?,?,?)')
     .run(id,normalized,digest(code),expires);
   return {id,code};
  },
  list() {
   return db.prepare('SELECT id,label,expires,revoked,calls,audio_seconds,voice_characters FROM invitations ORDER BY rowid').all();
  },
  revoke(id) {
   return db.prepare('UPDATE invitations SET revoked=1 WHERE id=? AND revoked=0').run(id).changes===1;
  },
  login(code) {
   const time=now(),minute=Math.floor(time/60);
   if(!countAttempt.run(minute).changes)throw error('Trop de tentatives. Réessaie dans une minute.',429);
   db.prepare('DELETE FROM login_attempts WHERE minute<?').run(minute);
   if(!validSecret(code))return null;
   db.prepare('DELETE FROM sessions WHERE expires<=?').run(time);
   const token=secret();
   return insertSession.run(digest(token),time+SESSION_SECONDS,digest(code),time).changes?token:null;
  },
  logout(token) {
   if(validSecret(token))db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(token));
  },
  consume(token,usage) {
   if(!validSecret(token))throw error('Connecte-toi pour continuer.',401);
   const [audioSeconds,voiceCharacters,callCount,creditCount]=pilotUsage(usage);
   const time=now();
   db.exec('BEGIN IMMEDIATE');
   try {
    if(!charge.run(audioSeconds,voiceCharacters,digest(token),time,time,LIMITS.calls,
                   audioSeconds,LIMITS.audioSeconds,voiceCharacters,LIMITS.voiceCharacters).changes) {
     if(!account(token))throw error('Connecte-toi pour continuer.',401);
     throw error('Ton quota du pilote est atteint.',429);
    }
    if((callCount||creditCount)&&!chargeProviders.run(callCount,creditCount,callCount,llmCalls,
                                                    creditCount,elevenLabsCredits).changes)
     throw error('Le budget du pilote est atteint.',429);
    db.exec('COMMIT');
   } catch (cause) {
    db.exec('ROLLBACK');
    throw cause;
   }
  }
 };
}
