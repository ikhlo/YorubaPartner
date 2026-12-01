import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {openPilot,openPilotStore,PERSONAL_LIMITS} from '../pilot.mjs';

test('individual invitations persist, revoke sessions and cap shared provider usage', t => {
 const dir=mkdtempSync(join(tmpdir(),'yoruba-pilot-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'pilot.sqlite');
 const first=openPilot(path), second=openPilot(path);
 t.after(()=>{ first.close(); second.close(); });
 const {id,code}=first.createInvite('élève 1');
 assert.equal(first.login('invalid'),null);
 const token=first.login(code);
 const otherToken=second.login(code);
 assert.equal(second.account(token),id);
 assert.equal(first.account(otherToken),id);
 for(let i=0;i<20;i++) first.consume(token,{audioSeconds:59});
 assert.throws(()=>second.consume(otherToken,{audioSeconds:21}),{status:429});
 second.consume(otherToken,{audioSeconds:20});
 assert.throws(()=>first.consume(token,{audioSeconds:1}),{status:429});
 second.logout(otherToken);
 assert.equal(first.account(otherToken),null);
 assert.equal(second.account(token),id);
 first.revoke(id);
 assert.equal(second.account(token),null);
 assert.equal(second.login(code),null);
});

test("charges a shared budget across invitations without billing failed requests", t => {
 const dir=mkdtempSync(join(tmpdir(),"yoruba-pilot-"));
 const path=join(dir,"pilot.sqlite");
 const first=openPilot(path,{llmCalls:2,elevenLabsCredits:7});
 const second=openPilot(path,{llmCalls:2,elevenLabsCredits:7});
 t.after(()=>{ first.close(); second.close(); rmSync(dir,{recursive:true,force:true}); });
 const one=first.login(first.createInvite("élève 1").code);
 const two=second.login(second.createInvite("élève 2").code);
 first.consume(one,{llmCalls:1,elevenLabsCredits:6});
 assert.throws(()=>second.consume(two,{llmCalls:1,elevenLabsCredits:2}),{status:429});
 second.consume(two,{llmCalls:1,elevenLabsCredits:1});
 assert.throws(()=>first.consume(one,{llmCalls:1}),{status:429});
 assert.throws(()=>first.consume(one,{elevenLabsCredits:-1}),RangeError);
 assert.equal(first.list().reduce((total,row)=>total+row.calls,0),2);
});

test("new invitations expire after fifteen days", t => {
 const dir=mkdtempSync(join(tmpdir(),"yoruba-pilot-"));
 const pilot=openPilot(join(dir,"pilot.sqlite"));
 t.after(()=>{ pilot.close(); rmSync(dir,{recursive:true,force:true}); });
 const now=Math.floor(Date.now()/1000);
 pilot.createInvite("élève");
 assert.ok(Math.abs(pilot.list()[0].expires-now-15*86400)<=1);
});

test('a code cannot use another code’s share or spend its last dialogue call on a relance', t=>{
 const dir=mkdtempSync(join(tmpdir(),'yoruba-pilot-'));
 const {audioCredits}=PERSONAL_LIMITS;
 const pilot=openPilot(join(dir,'pilot.sqlite'),{llmCalls:60,elevenLabsCredits:audioCredits*2});
 t.after(()=>{pilot.close();rmSync(dir,{recursive:true,force:true});});
 const one=pilot.createInvite('Élève 1');
 const token=pilot.login(one.code), otherDevice=pilot.login(one.code);
 const other=pilot.login(pilot.createInvite('Élève 2').code);
 pilot.consume(token,{elevenLabsCredits:audioCredits});
 assert.throws(()=>pilot.consume(otherDevice,{elevenLabsCredits:1}),{status:429,code:'pilot_personal_quota'});
 pilot.consume(other,{elevenLabsCredits:audioCredits});
 for(let i=0;i<3;i++)pilot.consume(token,{llmCalls:1});
 assert.throws(()=>pilot.consume(token,{llmCalls:1}),{status:429,code:'pilot_personal_quota'});
 pilot.consume(token,{llmCalls:1,report:true});
 assert.throws(()=>pilot.consume(token,{llmCalls:1,report:true}),{status:429,code:'pilot_personal_quota'});
 assert.deepEqual(pilot.overview().budget,{llm:{used:4,limit:60},audio:{used:audioCredits*2,limit:audioCredits*2}});
});

function legacyDatabase(path) {
 const source=openPilot(path);
 const invite=source.createInvite('Ancien schéma');
 const expires=source.list()[0].expires;
 source.close();
 const raw=new DatabaseSync(path);
 raw.exec('UPDATE invitations SET expires=expires+1296000; DROP TABLE provider_usage; PRAGMA user_version=0');
 raw.close();
 return {...invite,expires};
}

test("opening a legacy SQLite database shortens the original expiry once", t => {
 const dir=mkdtempSync(join(tmpdir(),'yoruba-pilot-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'pilot.sqlite');
 const old=legacyDatabase(path);
 for(let i=0;i<2;i++){
  const pilot=openPilot(path);
  try {
   assert.equal(pilot.list()[0].expires,old.expires);
   assert.ok(pilot.login(old.code));
  } finally {
   pilot.close();
  }
 }
});

async function postgresSchema(t) {
 const {default:{Client}}=await import('pg');
 const admin=new Client({connectionString:process.env.PILOT_TEST_DATABASE_URL});
 await admin.connect();
 const schema='pilot_test_'+randomUUID().replaceAll('-','');
 await admin.query('CREATE SCHEMA '+schema);
 t.after(async ()=>{
  await admin.query('DROP SCHEMA '+schema+' CASCADE');
  await admin.end();
 });
 const url=new URL(process.env.PILOT_TEST_DATABASE_URL);
 url.searchParams.set('options','-c search_path='+schema);
 return url.href;
}

test("PostgreSQL preserves invitations and limits concurrent provider reservations",{
 skip:!process.env.PILOT_TEST_DATABASE_URL
}, async t => {
 const url=await postgresSchema(t);
 const env={PILOT_DATABASE_URL:url,PILOT_LLM_CALL_LIMIT:'2',PILOT_ELEVENLABS_CREDIT_LIMIT:'7'};
 const [first,second]=await Promise.all([openPilotStore(env),openPilotStore(env)]);
 const dir=mkdtempSync(join(tmpdir(),'yoruba-pilot-'));
 t.after(async ()=>{
  await Promise.all([first.close(),second.close()]);
  rmSync(dir,{recursive:true,force:true});
 });
 const {migratePilot}=await import('../pilot-migrate.mjs');
 const path=join(dir,'pilot.sqlite');
 const sqlite=openPilot(path,{llmCalls:2,elevenLabsCredits:7});
 const recent=sqlite.createInvite('15 jours');
 const other=sqlite.createInvite('Deuxième élève');
 const revoked=sqlite.createInvite('Invitation révoquée');
 sqlite.revoke(revoked.id);
 const existingToken=sqlite.login(recent.code);
 sqlite.consume(existingToken,{llmCalls:1,elevenLabsCredits:3});
 sqlite.recordCompleted(recent.id,{message:1});
 const before=new Map(sqlite.list().map(row=>[row.id,row]));
 sqlite.close();

 assert.equal(await migratePilot(path,url),3);
 assert.equal(await migratePilot(path,url),0);
 assert.equal((await first.list()).find(row=>row.id===recent.id).expires,before.get(recent.id).expires);
 assert.equal(await first.account(existingToken),recent.id);
 const migrated=(await first.overview(recent.id)).invitations.find(invite=>invite.owner);
 assert.ok(migrated.lastLogin&&migrated.lastUsage);
 assert.deepEqual([migrated.messages,migrated.llmCalls,migrated.audioCredits],[1,1,3]);
 assert.equal(await first.login(revoked.code),null);
 const one=await first.login(recent.code), two=await second.login(other.code);
 assert.equal(await second.account(one),recent.id);
 assert.equal(await first.account(two),other.id);
 const results=await Promise.allSettled([
  first.consume(one,{llmCalls:1,elevenLabsCredits:4}),
  second.consume(two,{llmCalls:1,elevenLabsCredits:4})
 ]);
 assert.deepEqual(results.map(result=>result.status).sort(),['fulfilled','rejected']);
 assert.equal(results.find(result=>result.status==='rejected').reason.status,429);
 assert.equal((await first.list()).reduce((total,row)=>total+row.calls,0),2);
 const overview=await first.overview(recent.id);
 assert.deepEqual(overview.budget,{llm:{used:2,limit:2},audio:{used:7,limit:7}});
 assert.equal(overview.invitations.reduce((total,row)=>total+row.audioCredits,0),7);
});

test("migration from an unmodified SQLite database keeps legacy codes and uses the original creation date",{
 skip:!process.env.PILOT_TEST_DATABASE_URL
}, async t => {
 const url=await postgresSchema(t);
 const dir=mkdtempSync(join(tmpdir(),'yoruba-pilot-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const legacyPath=join(dir,'legacy.sqlite');
 const old=legacyDatabase(legacyPath);
 const {migratePilot}=await import('../pilot-migrate.mjs');
 assert.equal(await migratePilot(legacyPath,url),1);
 const pilot=await openPilotStore({DATABASE_URL:url,VERCEL:'1'});
 try {
  assert.equal((await pilot.list())[0].expires,old.expires);
  assert.ok(await pilot.login(old.code));
 } finally {
  await pilot.close();
 }
});

test('PostgreSQL applies the same personal quota across devices and instances',{
 skip:!process.env.PILOT_TEST_DATABASE_URL
},async t=>{
 const DATABASE_URL=await postgresSchema(t);
 const {audioCredits}=PERSONAL_LIMITS;
 const env={DATABASE_URL,PILOT_LLM_CALL_LIMIT:'60',PILOT_ELEVENLABS_CREDIT_LIMIT:String(audioCredits*2)};
 const [first,second]=await Promise.all([openPilotStore(env),openPilotStore(env)]);
 t.after(()=>Promise.all([first.close(),second.close()]));
 const invite=await first.createInvite('Élève 1');
 const one=await first.login(invite.code), two=await second.login(invite.code);
 await first.consume(one,{elevenLabsCredits:audioCredits-1});
 const reservations=await Promise.allSettled([
  first.consume(one,{elevenLabsCredits:1}),second.consume(two,{elevenLabsCredits:1})
 ]);
 assert.equal(reservations.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(reservations.find(r=>r.status==='rejected').reason.code,'pilot_personal_quota');
 const other=await second.login((await first.createInvite('Élève 2')).code);
 await first.consume(other,{elevenLabsCredits:audioCredits});
 for(let i=0;i<3;i++)await first.consume(one,{llmCalls:1});
 await assert.rejects(second.consume(two,{llmCalls:1}),{code:'pilot_personal_quota'});
 await second.consume(two,{llmCalls:1,report:true});
 const {budget}=await first.overview();
 assert.deepEqual(budget,{llm:{used:4,limit:60},audio:{used:audioCredits*2,limit:audioCredits*2}});
});
