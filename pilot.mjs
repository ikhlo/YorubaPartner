import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {closeSync, openSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

export const SESSION_SECONDS=60*60*24*7;
const INVITE_SECONDS=60*60*24*30;
const LIMITS={calls:500,audioSeconds:1200,voiceCharacters:40000};
const secret=()=>randomBytes(24).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest('hex');
const validSecret=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{32}$/.test(value);
const now=()=>Math.floor(Date.now()/1000);
const error=(message,status)=>Object.assign(new Error(message),{status});

export function openPilot(path) {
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
 `);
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
 return {
  close:()=>db.close(),
  account,
  createInvite(label) {
   if(typeof label!=='string'||!label.trim()||label.length>100||/[\x00-\x1f\x7f]/.test(label))
    throw new Error('Indique un libellé entre 1 et 100 caractères.');
   const id=randomUUID(),code=secret();
   db.prepare('INSERT INTO invitations (id,label,code_hash,expires) VALUES (?,?,?,?)')
     .run(id,label.trim(),digest(code),now()+INVITE_SECONDS);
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
  consume(token,{audioSeconds=0,voiceCharacters=0}={}) {
   if(!validSecret(token))throw error('Connecte-toi pour continuer.',401);
   const time=now();
   if(charge.run(audioSeconds,voiceCharacters,digest(token),time,time,LIMITS.calls,
                 audioSeconds,LIMITS.audioSeconds,voiceCharacters,LIMITS.voiceCharacters).changes)return;
   if(!account(token))throw error('Connecte-toi pour continuer.',401);
   throw error('Ton quota du pilote est atteint.',429);
  }
 };
}
