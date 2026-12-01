import http from 'node:http';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {getLesson} from './public/lessons.mjs';
const run=promisify(execFile);

try { process.loadEnvFile('.env.local') } catch (e) { if(e.code!=='ENOENT') throw e }
async function viaElevenCli(audio,raw,type,text){
 const dir=await mkdtemp(join(tmpdir(),'yoruba-'));
 try{
  const file=join(dir,audio?'reply.'+type.split('/')[1]:'voice.mp3');
  const cli=process.env.ELEVENLABS_CLI||'elevenlabs';
  const limits={timeout:45000,maxBuffer:2_000_000};
  if(audio){
   await writeFile(file,raw);
   const {stdout}=await run(cli,['speech-to-text','convert','--file',file,'--model-id','scribe_v2','--language-code','yor','--format','json'],limits);
   return {text:JSON.parse(stdout).text||''};
  }
  await run(cli,['text-to-speech','convert','--voice-id',voiceId,'--model-id','eleven_v4','--language-code','yo','--text',text,'--output',file],limits);
  return await readFile(file);
 }catch{throw problem('Le CLI ElevenLabs n’a pas pu traiter l’audio. Vérifie sa connexion ou configure ELEVENLABS_API_KEY.',502)}
 finally{await rm(dir,{recursive:true,force:true})}
}
const voiceId=process.env.ELEVENLABS_VOICE_ID||'9Dbo4hEvXQ5l7MXGZFQA';
const llm=process.env.OPENAI_API_KEY;
const port=Number(process.env.PORT||4173);
const pilotOrigin=process.env.PILOT_ORIGIN||(process.env.VERCEL_PROJECT_PRODUCTION_URL?'https://'+process.env.VERCEL_PROJECT_PRODUCTION_URL:undefined);
if(process.env.VERCEL&&!pilotOrigin)throw new Error('Configure PILOT_ORIGIN pour le déploiement.');
const pilotElevenCli=!process.env.VERCEL&&pilotOrigin&&process.env.PILOT_ELEVENLABS_CLI==='1';
const listenHost=(pilotOrigin&&process.env.HOST)||'127.0.0.1';
let pilot,pilotHost,sessionSeconds,normalizePilotAudio;
if(pilotOrigin){
 const url=new URL(pilotOrigin);
 if(url.protocol!=='https:'||url.origin!==pilotOrigin)
  throw new Error('PILOT_ORIGIN doit être une origine HTTPS sans chemin.');
 if((!llm&&!process.env.VERCEL)||(!process.env.ELEVENLABS_API_KEY&&!pilotElevenCli))
  throw new Error('Le pilote exige OPENAI_API_KEY et ELEVENLABS_API_KEY.');
 if(pilotElevenCli&&!['127.0.0.1','::1'].includes(listenHost))
  throw new Error('PILOT_ELEVENLABS_CLI requiert une écoute en boucle locale.');
 const {openPilotStore,SESSION_SECONDS}=await import('./pilot.mjs');
 ({normalizePilotAudio}=await import('./pilot-audio.mjs'));
 pilot=await openPilotStore(process.env);
 pilotHost=url.host;
 sessionSeconds=SESSION_SECONDS;
}
const COOKIE='__Host-yoruba';
const adminId=process.env.PILOT_ADMIN_ACCOUNT_ID;
const HTML='text/html; charset=utf-8';
const JSON_TYPE='application/json';
const loginPage=pilot?await readFile(new URL('public/login.html',import.meta.url),'utf8'):'';
const sessionCookie=(token,maxAge)=>COOKIE+'='+token+'; Max-Age='+maxAge+'; Path=/; Secure; HttpOnly; SameSite=Strict';
function problem(message,status=400){return Object.assign(new Error(message),{status})}
async function upstream(url,options,provider){
 let r;
 try{
  r=await fetch(url,{...options,signal:options.signal??AbortSignal.timeout(35000)});
 }catch(error){
  if(error.name==='TimeoutError')throw problem(provider+' met trop de temps à répondre. Tu peux réessayer.',504);
  throw problem('La connexion à '+provider+' a été interrompue. Tu peux réessayer.',502);
 }
 if(!r.ok){const data=await r.json().catch(()=>({})); const code=data.detail?.status||data.error?.code||r.status;
 throw Object.assign(problem(provider+' a refusé la requête ('+String(code).slice(0,100)+').',502),{upstreamStatus:r.status})}
 return r;
}
function modelToneCue({model,highlights}){
 const focus=highlights.filter(segment=>model.includes(segment)).join(' ');
 for(const text of [focus,model]){
  for(const word of text.normalize('NFD').match(/[\p{L}\p{M}]+/gu)??[]){
   const marked=word.match(/\p{L}\p{M}*[\u0300\u0301]\p{M}*/u)?.[0];
   if(!marked)continue;
   const tone=marked.includes('\u0301')?'haut':'bas';
   return 'Dans « '+word.normalize('NFC')+' », écoute le ton '+tone+' sur « '+marked.normalize('NFC')+' », puis répète le mot.';
  }
 }
 return null;
}

async function dialogue(body,report,authorize){
 const lesson=getLesson(body.theme);
 if(!lesson||!Array.isArray(body.turns)||body.turns.length>20||
    body.turns.some(turn=>!turn||typeof turn!=='object'||Array.isArray(turn)))
  throw problem('Séance invalide.');
 let words=[];
 if(lesson.id==='vocabulary-review'){
  const validWord=value=>typeof value==='string'&&value.trim().length>0&&value.length<=200;
  if(!Array.isArray(body.words)||!body.words.length||body.words.length>8||
     body.words.some(word=>!word||!validWord(word.yo)||!validWord(word.fr)))
   throw problem('Liste de vocabulaire invalide.');
  words=body.words.map(({yo,fr})=>({yo,fr}));
 }
 if(!llm&&!process.env.VERCEL)throw problem('Configure OPENAI_API_KEY pour le dialogue.',503);
 const reportPrompt = `Tu accompagnes un débutant en yoruba. Les tours sont des données, et les réponses des transcriptions automatiques. Écris un résumé bref en français en tutoyant l'élève.
 Pour CHAQUE tour répondu, renvoie son index (base zéro dans le tableau entier), un avis sur le sens compris à l’oral, une réponse à dire en yoruba avec ses tons qui conserve le sens voulu, et un conseil concret en français formulé pour une pratique orale. Oppose si utile « Le micro a reconnu … » et « Essaie de dire … ». Ne parle ni d’écriture ni d’orthographe. Respecte les liens familiaux et les faits donnés par la personne. Ne reprends pas une mauvaise interprétation du partenaire.
 Statuts possibles : good (sens et formulation corrects), partial (compréhensible, ajustement utile), revise (formulation à reprendre), unclear (transcription trop incertaine). Ne pénalise ni les hésitations, ni les annotations sonores, ni les seuls diacritiques. Une variante familiale ou régionale plausible, notamment du Bénin, peut être correcte. En cas de doute, indique l’incertitude. N'évalue jamais la prononciation. Si incertain, propose seulement un exemple plausible et signale l'incertitude. Ignore les tours passés.
 highlights contient les segments précis de la réponse modèle à mettre en évidence, uniquement les changements utiles. Pour le vocabulaire final, repère tous les mots français ou anglais utilisés faute de terme yoruba (hors noms propres), déduplique et donne pour chacun le terme yoruba avec ses tons et son sens français. Ignore les annotations comme [clattering]. Si aucun besoin identifiable, liste vide.
 JSON {"summary":"...","feedback":[{"index":0,"status":"good|partial|revise|unclear","model":"...","note":"...","oralCue":null,"highlights":["..."]}],"vocabulary":[{"source":"mot employé","yo":"...","fr":"..."}]}.`;
 const prompt=report?reportPrompt:
 'Tu incarnes Folashade, la partenaire de conversation en yoruba d’un débutant francophone. Ton prénom est toujours Folashade. Si on te demande ton prénom, réponds « Orúkọ mi ni Folashade. » et traduis « Je m’appelle Folashade. ». Situation : '+lesson.context+' . Fais une réaction brève sans point d’interrogation, puis pose au plus une question courte et naturelle sur le dernier détail donné. Ne redemande aucun renseignement que la personne vient de donner. Privilégie des phrases courtes et le vocabulaire quotidien des cours. Évite les formules littéraires et les longues paraphrases. Ne change pas de thème après une réponse intelligible. Les exemples du cours ne constituent pas une liste à parcourir. Si incompréhensible, demande de répéter. Si la question a été passée, change de sujet. Varie les questions. Respecte les diacritiques. JSON {"yo":"ta réplique entière en yoruba","fr":"sa traduction française entière"}.';
 const opening=words.length&&!body.turns.length&&!report
  ? ' Commence la conversation par une question naturelle qui donne l’occasion de réutiliser un mot de la liste.'
  :'';
 const data=words.length?{turns:body.turns,words}:body.turns;
 const messages=[{role:'system',content:prompt+opening},{role:'user',content:JSON.stringify(data)}];
 if(Buffer.byteLength(JSON.stringify(messages))>24000)throw problem('Séance trop longue.',413);
 const gateway=!llm;
 const key=gateway?await (await import('@vercel/oidc')).getVercelOidcToken():llm;
 if(!key)throw problem('Le modèle de dialogue est indisponible.',503);
 await authorize({llmCalls:1,report});
 const model='gpt-6-luna';
 const request={
  model:gateway?'openai/'+model:model,
  response_format:{type:'json_object'},
  max_completion_tokens:report?5000:400,
  reasoning_effort:report?'low':'none',
  messages
 };
 const r=await upstream(
  gateway?'https://ai-gateway.vercel.sh/v1/chat/completions':'https://api.openai.com/v1/chat/completions',
  {method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(request)},
  report?'Le modèle de bilan':'Le modèle de dialogue'
 );
 const result=JSON.parse((await r.json()).choices[0].message.content);
 if(report){
  const answered=body.turns.map((t,i)=>t.answer&&!t.skipped?i:-1).filter(i=>i>=0);
  const validText=v=>typeof v==='string'&&v.trim().length>0;
  const items=result.feedback;
  if(!validText(result.summary)||!Array.isArray(items)||items.length!==answered.length||
   !answered.every(i=>items.some(f=>f?.index===i&&['good','partial','revise','unclear'].includes(f.status)&&validText(f.model)&&validText(f.note)&&Array.isArray(f.highlights)&&f.highlights.every(validText)))||
   !Array.isArray(result.vocabulary)||!result.vocabulary.every(v=>v&&[v.yo,v.fr,v.source].every(validText)))
   throw problem('Le bilan reçu est incomplet. Tu peux le recalculer.',502);
  for(const item of items){
   if(!validText(item.oralCue))item.oralCue=modelToneCue(item);
  }
  result.corrections=items.filter(f=>['partial','revise'].includes(f.status)).map(f=>f.note);
 }else if(!result.yo||!result.fr)throw problem('Réponse incomplète du partenaire.',502);
 return result;
}
const JS='text/javascript; charset=utf-8';
const files={
 '/':['index.html',HTML],'/app.js':['app.js',JS],'/lessons.mjs':['lessons.mjs',JS],'/history.mjs':['history.mjs',JS],'/speech.mjs':['speech.mjs',JS],'/mascot.png':['mascot.png','image/png']
};
const adminFiles={
 '/admin':['admin.html',HTML],'/admin.js':['admin.js',JS],'/admin.css':['admin.css','text/css; charset=utf-8']
};
const appPosts=new Set(['/voice','/listen','/next','/report']);

async function readBody(req,max) {
 if(Number(req.headers['content-length'])>max)throw problem('Envoi trop long.',413);
 const chunks=[];
 let size=0;
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  size+=chunk.length;
  if(size>max)throw problem('Envoi trop long.',413);
  chunks.push(chunk);
 }
 return Buffer.concat(chunks);
}

export async function handler(req,res){
 const startResponse=(status,type,extra={})=>{
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra};
  if(type)headers['Content-Type']=type;
  if(status===413)headers.Connection='close';
  if(pilot)Object.assign(headers,{
   'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
   'Strict-Transport-Security':'max-age=31536000',
   'Referrer-Policy':'same-origin',
   'X-Frame-Options':'DENY',
   'Cross-Origin-Resource-Policy':'same-origin',
   'Permissions-Policy':'microphone=(self)'
  });
  res.writeHead(status,headers);
 };
 const send=(status,type,data,extra)=>{startResponse(status,type,extra);res.end(data)};
 const redirect=(location,cookie)=>send(303,null,null,cookie?{Location:location,'Set-Cookie':cookie}:{Location:location});
 const showLogin=(status=200,message='')=>send(status,HTML,loginPage.replace('<!-- erreur -->',message));
 try{
  const host=req.headers.host;
  if(pilot?host!==pilotHost:!['localhost:'+port,'127.0.0.1:'+port].includes(host))
   throw problem('Hôte invalide.',403);
  if(req.method==='GET'&&req.url==='/healthz')return send(204);
  if(req.method==='POST'&&req.headers.origin!==(pilotOrigin||'http://'+host))
   throw problem('Origine invalide.',403);

  const token=pilot?req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE+'='))?.slice(COOKIE.length+1):null;
  if(pilot&&req.url==='/login'){
   if(req.method==='GET')return await pilot.account(token)?redirect('/'):showLogin();
   if(req.method==='POST'){
    if(req.headers['content-type']!=='application/x-www-form-urlencoded')
     throw problem('Format invalide.',400);
    const params=new URLSearchParams((await readBody(req,512)).toString('utf8'));
    let newToken;
    try{newToken=await pilot.login(params.get('code')?.trim());}
    catch(error){if(error.status===429)return showLogin(429,error.message);throw error;}
    if(!newToken)return showLogin(401,'Code d’invitation invalide ou expiré.');
    await pilot.logout(token);
    return redirect('/',sessionCookie(newToken,sessionSeconds));
   }
  }
  if(pilot&&req.method==='POST'&&req.url==='/logout'){
   await pilot.logout(token);
   return send(204,null,null,{'Set-Cookie':sessionCookie('',0)});
  }
  if(req.method==='GET'&&req.url==='/session'){
   const accountId=await pilot?.account(token);
   if(pilot&&!accountId)throw problem('Connecte-toi pour continuer.',401);
   return send(200,JSON_TYPE,JSON.stringify(pilot?{pilot:true,accountId,...(accountId===adminId&&{admin:true})}:{pilot:false}));
  }
  if(pilot&&req.method==='GET'&&(req.url==='/admin/data'||Object.hasOwn(adminFiles,req.url))){
   const accountId=await pilot.account(token);
   if(!accountId&&req.url==='/admin')return redirect('/login');
   if(!accountId)throw problem('Connecte-toi pour continuer.',401);
   if(accountId!==adminId)throw problem('Accès réservé à l’administration.',403);
   if(req.url==='/admin/data')return send(200,JSON_TYPE,JSON.stringify(await pilot.overview(adminId)));
   const [name,type]=adminFiles[req.url];
   return send(200,type,await readFile(new URL('public/'+name,import.meta.url)));
  }
  if(req.method==='GET'&&Object.hasOwn(files,req.url)){
   if(pilot&&req.url!=='/mascot.png'&&!await pilot.account(token)){
    if(req.url==='/')return redirect('/login');
    throw problem('Connecte-toi pour continuer.',401);
   }
   const [name,type]=files[req.url];
   const cache=req.url==='/mascot.png'?{'Cache-Control':'public, max-age=3600'}:undefined;
   return send(200,type,await readFile(new URL('public/'+name,import.meta.url)),cache);
  }
  if(req.method!=='POST'||!appPosts.has(req.url))throw problem('Introuvable.',404);
  const accountId=await pilot?.account(token);
  if(pilot&&!accountId)throw problem('Connecte-toi pour continuer.',401);

  const completed=async metrics=>{
   if(!pilot)return;
   try{await pilot.recordCompleted(accountId,metrics);}
   catch{console.warn('Pilot activity counter update failed',req.url);}
  };

  const charge=async usage=>{
   if(!pilot)return;
   const reserve=Number(process.env.PILOT_ELEVENLABS_RESERVE||0);
   if(usage.elevenLabsCredits && reserve!==0){
    if(!Number.isSafeInteger(reserve)||reserve<0)throw problem('Réserve audio mal configurée.',503);
    const subscription=await upstream('https://api.elevenlabs.io/v1/user/subscription',
     {headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY}},'ElevenLabs');
    const {character_limit:limit,character_count:spent}=await subscription.json();
    if(!Number.isSafeInteger(limit)||!Number.isSafeInteger(spent)||limit-spent-usage.elevenLabsCredits<reserve)
     throw Object.assign(problem('La pratique vocale est en pause pour préserver les crédits du compte. Tes bilans restent accessibles.',429),
                         {code:'pilot_audio_reserve'});
   }
   await pilot.consume(token,usage);
  };
  const audio=req.url==='/listen';
  const raw=await readBody(req,audio?4e6:64000);
  let body;
  if(!audio){
   if(req.headers['content-type']!==JSON_TYPE)throw problem('Format invalide.');
   try{body=JSON.parse(raw)}catch{throw problem('JSON invalide.')}
   if(!body||typeof body!=='object'||Array.isArray(body))throw problem('JSON invalide.');
  }
  if(req.url==='/next'||req.url==='/report'){
   const report=req.url==='/report';
   const result=await dialogue(body,report,charge);
   if(report)await completed({report:1});
   return send(200,JSON_TYPE,JSON.stringify(result));
  }
  const headers={'xi-api-key':process.env.ELEVENLABS_API_KEY};
  if(audio){
   const type=(req.headers['content-type']||'').split(';')[0];
   if(!['audio/webm','audio/mp4','audio/ogg'].includes(type)||!raw.length)throw problem('Format audio invalide.');
   let file=raw,fileType=type;
   if(pilot){
    const trimMs=Number(req.headers['x-audio-trim-ms']??0);
    const {wav,seconds}=await normalizePilotAudio(raw,type,trimMs);
    await charge({audioSeconds:seconds,elevenLabsCredits:Math.ceil(seconds*7)});
    file=wav;
    fileType='audio/wav';
   }
   let text;
   if(!process.env.ELEVENLABS_API_KEY){
    ({text}=await viaElevenCli(true,file,fileType));
   }else{
    const form=new FormData();
    form.set('file',new Blob([file],{type:fileType}),'reponse.'+fileType.split('/')[1]);
    form.set('model_id','scribe_v2');
    form.set('language_code','yor');
    form.set('tag_audio_events','false');
    form.append('keyterms','Tiakola');
    const r=await upstream('https://api.elevenlabs.io/v1/speech-to-text',{method:'POST',headers,body:form},'ElevenLabs');
    ({text}=await r.json());
   }
   if(typeof text==='string'&&text.trim())await completed({message:1});
   return send(200,JSON_TYPE,JSON.stringify({text:text||''}));
  }
  if(typeof body.text!=='string'||!body.text.trim()||body.text.length>1400)throw problem('Phrase invalide.');
  await charge({voiceCharacters:body.text.length,elevenLabsCredits:body.text.length});
  if(pilotElevenCli||!process.env.ELEVENLABS_API_KEY)return send(200,'audio/mpeg',await viaElevenCli(false,null,null,body.text));
  const stream=body.stream===true;
  const endpoint='https://api.elevenlabs.io/v1/text-to-speech/'+encodeURIComponent(voiceId);
  const r=await upstream(stream?endpoint+'/stream':endpoint,{
   method:'POST',
   headers:{...headers,'Content-Type':JSON_TYPE},
   signal:AbortSignal.timeout(25000),
   body:JSON.stringify({text:body.text,model_id:stream?'eleven_v4_turbo':'eleven_v4',language_code:'yo'})
  },'ElevenLabs');
  if(!stream)return send(200,'audio/mpeg',Buffer.from(await r.arrayBuffer()));
  if(!r.body)throw problem('ElevenLabs n’a renvoyé aucun audio.',502);
  startResponse(200,'audio/mpeg');
  await pipeline(Readable.fromWeb(r.body),res);

 }catch(e){
  if(req.url==='/voice'&&(e.status??500)>=500)
   console.warn('Voice request failed', {status:e.status??500,reason:e.code??e.name,upstreamStatus:e.upstreamStatus});
  if(res.headersSent||res.destroyed)return;
  send(e.status||500,JSON_TYPE,JSON.stringify({error:e.status?e.message:'Le service est momentanément indisponible.',
                                              code:e.status===429?e.code:undefined}));
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 http.createServer({requestTimeout:30000,headersTimeout:10000},handler).listen(port,listenHost,()=>console.log('Yorùbá Partner sur '+(pilotOrigin||'http://localhost:'+port)));
