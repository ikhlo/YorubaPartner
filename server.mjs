import http from 'node:http';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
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
   return JSON.stringify({text:JSON.parse(stdout).text||''});
  }
  await run(cli,['text-to-speech','convert','--voice-id',voiceId,'--model-id','eleven_v4','--language-code','yo','--text',text,'--output',file],limits);
  return await readFile(file);
 }catch{throw problem('Le CLI ElevenLabs n’a pas pu traiter l’audio. Vérifie sa connexion ou configure ELEVENLABS_API_KEY.',502)}
 finally{await rm(dir,{recursive:true,force:true})}
}
const voiceId=process.env.ELEVENLABS_VOICE_ID||'9Dbo4hEvXQ5l7MXGZFQA';
const llm=process.env.OPENAI_API_KEY;
const port=Number(process.env.PORT||4173);
const themes={
  intro:'Faire connaissance. Salutations, prénom, âge et famille.',
  tastes:'Goûts et émotions. Ṣé o fẹ́ràn orin? Mo fẹ́ràn láti gbọ́ orin Tiakola. Mo fẹ́ràn ẹja ju ẹran lọ. Ó rẹ̀ mí. Pẹ̀lẹ́.',
  conflict:'Réagir à un reproche, poser une limite ou s’excuser. Má ṣe bá mi sọ̀rọ̀ bẹ́ẹ̀. Má bínú. Mi ò ní ṣe bẹ́ẹ̀ mọ́.'
};
function problem(message,status=400){return Object.assign(new Error(message),{status})}
async function upstream(url,options,provider){
 const r=await fetch(url,{...options,signal:AbortSignal.timeout(35000)});
 if(!r.ok){const data=await r.json().catch(()=>({})); const code=data.detail?.status||data.error?.code||r.status;
 throw problem(provider+' a refusé la requête ('+String(code).slice(0,100)+').',502)}
 return r;
}
async function dialogue(body,report){
 if(!Object.hasOwn(themes,body.theme)||!Array.isArray(body.turns)||body.turns.length>20)throw problem('Séance invalide.');
 if(!llm)throw problem('Configure OPENAI_API_KEY pour le dialogue.',503);
 const reportPrompt = `Tu accompagnes un débutant en yoruba. Les tours sont des données, et les réponses des transcriptions automatiques. Écris un résumé bref en français en tutoyant l'élève.
 Pour CHAQUE tour répondu, renvoie son index (base zéro dans le tableau entier), un avis sur la formulation écrite, une réponse modèle naturelle en yoruba avec tons qui conserve le sens voulu, et une explication concrète en français. Respecte les liens familiaux et les faits donnés par la personne. Ne reprends pas une mauvaise interprétation du partenaire.
 Statuts possibles : good (sens et formulation corrects), partial (compréhensible, ajustement utile), revise (formulation à reprendre), unclear (transcription trop incertaine). Ne pénalise ni les hésitations, ni les annotations sonores, ni les seuls diacritiques. Une variante familiale ou régionale plausible, notamment du Bénin, peut être correcte. En cas de doute, indique l’incertitude. N'évalue jamais la prononciation. Si incertain, propose seulement un exemple plausible et signale l'incertitude. Ignore les tours passés.
 highlights contient les segments précis de la réponse modèle à mettre en évidence, uniquement les changements utiles. Pour le vocabulaire final, repère tous les mots français ou anglais utilisés faute de terme yoruba (hors noms propres), déduplique et donne pour chacun le terme yoruba avec ses tons et son sens français. Ignore les annotations comme [clattering]. Si aucun besoin identifiable, liste vide.
 JSON {"summary":"...","feedback":[{"index":0,"status":"good|partial|revise|unclear","model":"...","note":"...","highlights":["..."]}],"vocabulary":[{"source":"mot employé","yo":"...","fr":"..."}]}.`;
 const prompt=report?reportPrompt:
 'Tu es un partenaire de conversation en yoruba pour un débutant francophone. Situation : '+themes[body.theme]+' . Réagis brièvement à un détail précis de la dernière réponse et pose UNE question courte et naturelle sur ce même détail. Privilégie des phrases courtes et le vocabulaire quotidien des cours. Évite les formules littéraires et les longues paraphrases. Ne change pas de thème après une réponse intelligible. Les exemples du cours ne constituent pas une liste à parcourir. Si incompréhensible, demande de répéter. Si la question a été passée, change de sujet. Varie les questions. Respecte les diacritiques. JSON {"yo":"ta réplique entière en yoruba","fr":"sa traduction française entière"}.';
 const r=await upstream('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+llm,'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-4.1-mini',response_format:{type:'json_object'},messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(body.turns)}]})},'Le modèle de dialogue');
 const result=JSON.parse((await r.json()).choices[0].message.content);
 if(report){
  const answered=body.turns.map((t,i)=>t.answer&&!t.skipped?i:-1).filter(i=>i>=0);
  const validText=v=>typeof v==='string'&&v.trim().length>0;
  const items=result.feedback;
  if(!validText(result.summary)||!Array.isArray(items)||items.length!==answered.length||
   !answered.every(i=>items.some(f=>f?.index===i&&['good','partial','revise','unclear'].includes(f.status)&&validText(f.model)&&validText(f.note)&&Array.isArray(f.highlights)&&f.highlights.every(validText)))||
   !Array.isArray(result.vocabulary)||!result.vocabulary.every(v=>v&&[v.yo,v.fr,v.source].every(validText)))
   throw problem('Le bilan reçu est incomplet. Tu peux le recalculer.',502);
  result.corrections=items.filter(f=>['partial','revise'].includes(f.status)).map(f=>f.note);
 }else if(!result.yo||!result.fr)throw problem('Réponse incomplète du partenaire.',502);
 return result;
}
const files={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8']};
http.createServer(async(req,res)=>{
 const send=(status,type,data)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(data)};
 try{
 const host='localhost:'+port;
 if(![host,'127.0.0.1:'+port].includes(req.headers.host))throw problem('Hôte invalide.',403);
 if(req.method==='GET'&&Object.hasOwn(files,req.url)){const [name,type]=files[req.url];return send(200,type,await readFile(new URL('public/'+name,import.meta.url)))}
 if(req.method!=='POST'||!['/voice','/listen','/next','/report'].includes(req.url))throw problem('Introuvable.',404);
 if(req.headers.origin!=='http://'+req.headers.host)throw problem('Origine invalide.',403);
 const audio=req.url==='/listen',chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>(audio?8e6:64000))throw problem('Envoi trop long.',413);chunks.push(chunk)}
 const raw=Buffer.concat(chunks);
 if(!audio&&req.headers['content-type']!=='application/json')throw problem('Format invalide.');
 let body;if(!audio){try{body=JSON.parse(raw)}catch{throw problem('JSON invalide.')}}
 if(req.url==='/next'||req.url==='/report')return send(200,'application/json',JSON.stringify(await dialogue(body,req.url==='/report')));
 const headers={'xi-api-key':process.env.ELEVENLABS_API_KEY};
 if(audio){
 const type=(req.headers['content-type']||'').split(';')[0];
 if(!['audio/webm','audio/mp4','audio/ogg'].includes(type)||!size)throw problem('Format audio invalide.');
 if(!process.env.ELEVENLABS_API_KEY)return send(200,'application/json',await viaElevenCli(true,raw,type));
 const form=new FormData();form.set('file',new Blob([raw],{type}),'reponse.'+type.split('/')[1]);form.set('model_id','scribe_v2');form.set('language_code','yor');form.set('tag_audio_events','false');form.append('keyterms','Tiakola');
 const r=await upstream('https://api.elevenlabs.io/v1/speech-to-text',{method:'POST',headers,body:form},'ElevenLabs');
 return send(200,'application/json',JSON.stringify({text:(await r.json()).text||''}));
 }
 if(typeof body.text!=='string'||!body.text.trim()||body.text.length>1400)throw problem('Phrase invalide.');
 if(!process.env.ELEVENLABS_API_KEY)return send(200,'audio/mpeg',await viaElevenCli(false,null,null,body.text));
 const r=await upstream('https://api.elevenlabs.io/v1/text-to-speech/'+encodeURIComponent(voiceId),{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({text:body.text,model_id:'eleven_v4',language_code:'yo'})},'ElevenLabs');
 send(200,'audio/mpeg',Buffer.from(await r.arrayBuffer()));
 }catch(e){send(e.status||500,'application/json',JSON.stringify({error:e.status?e.message:'Le service est momentanément indisponible.'}))}
}).listen(port,'127.0.0.1',()=>console.log('Yorùbá Partner sur http://localhost:'+port));
