import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {request} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {openPilot} from '../pilot.mjs';

const origin='https://pilot.example.test';
const host=new URL(origin).host;

function http(port,path,{method='GET',headers={},body}={}) {
 return new Promise((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port,path,method,headers:{Host:host,...headers}},response=>{
   const chunks=[];
   response.on('data',chunk=>chunks.push(chunk));
   response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks).toString()}));
  });
  req.on('error',reject);
  req.end(body);
 });
}

test('pilot HTTP protects routes, enforces origin, protects the credit reserve and forwards only one final call', {timeout:15000}, async t=>{
 const listener=createServer().listen(0,'127.0.0.1');
 await once(listener,'listening');
 const {port}=listener.address();
 await new Promise(resolve=>listener.close(resolve));

 const dir=mkdtempSync(join(tmpdir(),'yoruba-pilot-http-'));
 const path=join(dir,'pilot.sqlite');
 const pilot=openPilot(path);
 const {id,code}=pilot.createInvite('élève');
 pilot.close();
 const db=new DatabaseSync(path);
 db.prepare('UPDATE invitations SET calls=497 WHERE id=?').run(id);
 db.close();

 const mock='data:text/javascript,'+encodeURIComponent(
  `globalThis.fetch=async (url, options)=>{
    if(String(url).endsWith('/user/subscription'))
      return Response.json({character_limit:30000,character_count:9990});
    if(String(url).includes('/text-to-speech/')){
      const body=JSON.parse(options.body);
      if(!String(url).endsWith('/stream')||body.model_id!=='eleven_v4_turbo'||body.language_code!=='yo')
        return new Response(null,{status:400});
      return new Response('mock audio');
    }
    const body=JSON.parse(options.body);
    const report=body.messages[0].content.includes('Pour CHAQUE tour');
    if(body.model!=='gpt-6-luna'||body.reasoning_effort!==(report?'low':'none'))
      return new Response(null,{status:400});
    const result=report
      ? {summary:'Résumé de test',feedback:[{index:0,status:'good',model:'Mo wà dáadáa.',note:'Réponse claire.',highlights:['dáadáa']}],vocabulary:[]}
      : {yo:'Báwo ni?',fr:'Comment vas-tu ?'};
    return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  }`);
 const child=spawn(process.execPath,['--import',mock,'server.mjs'],{
  env:{...process.env,PORT:String(port),HOST:'127.0.0.1',PILOT_ORIGIN:origin,PILOT_DB:path,
   PILOT_ELEVENLABS_CLI:'0',OPENAI_API_KEY:'mock',ELEVENLABS_API_KEY:'mock',
   PILOT_LLM_CALL_LIMIT:'60',PILOT_ELEVENLABS_CREDIT_LIMIT:'2500',PILOT_ELEVENLABS_RESERVE:'20000'},
  stdio:['ignore','pipe','inherit']
 });
 const closed=once(child,'close');
 t.after(async()=>{ child.kill(); await closed; rmSync(dir,{recursive:true,force:true}); });
 await Promise.race([once(child.stdout,'data'),closed.then(()=>{throw new Error('Serveur fermé au démarrage');})]);

 assert.equal((await http(port,'/healthz')).status,204);
 const home=await http(port,'/');
 assert.equal(home.status,303);
 assert.equal(home.headers.location,'/login');
 assert.equal((await http(port,'/app.js')).status,401);
 assert.equal((await http(port,'/login')).status,200);
 assert.equal((await http(port,'/login',{method:'POST'})).status,403);

 const login=await http(port,'/login',{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:'code='+code
 });
 assert.equal(login.status,303);
 const [cookie]=login.headers['set-cookie'];
 assert.match(cookie,/^__Host-yoruba=.{32}; Max-Age=1296000; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
 const sessionHeaders={Cookie:cookie.split(';')[0]};
 const session=await http(port,'/session',{headers:sessionHeaders});
 assert.deepEqual(JSON.parse(session.body),{pilot:true,accountId:id});
 assert.equal((await http(port,'/app.js',{headers:sessionHeaders})).status,200);

 for(const route of ['/next','/report']){
  const result=await http(port,route,{
   method:'POST',headers:{...sessionHeaders,Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({theme:'intro',turns:[{answer:'Mo wa daadaa.',skipped:false}]})
  });
  assert.equal(result.status,200);
  if(route==='/report')assert.match(JSON.parse(result.body).feedback[0].oralCue,/dáadáa.*ton haut/);
 }

 const say=(text='Báwo ni?')=>http(port,'/voice',{
  method:'POST',headers:{...sessionHeaders,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({text,stream:true})
 });
 const protectedBalance=await say('x'.repeat(11));
 assert.equal(protectedBalance.status,429);
 assert.match(protectedBalance.body,/préserver les crédits/);
 const replies=await Promise.all([say(),say()]);
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,429]);
 assert.equal(replies.find(r=>r.status===200).body,'mock audio');
 const logout=await http(port,'/logout',{method:'POST',headers:{...sessionHeaders,Origin:origin}});
 assert.equal(logout.status,204);
 assert.match(logout.headers['set-cookie'][0],/Max-Age=0/);
 assert.equal((await http(port,'/session',{headers:sessionHeaders})).status,401);
 assert.equal((await say()).status,401);
});
