import { LESSONS, getLesson } from './lessons.mjs';
import { historyEntry, openHistory, reviewWords } from './history.mjs';

import { readSpeech } from './speech.mjs';

const view=document.querySelector('main');
const reviewTheme='vocabulary-review';
const sessionMinutes=2, maxTurns=3, answerWaitMs=45000;
let session, historyStore, authChannel, isAdmin;
const el=id=>document.getElementById(id);
function button(id,fn){el(id).onclick=fn}
function control(parent,label,onClick){
 const b=document.createElement('button');
 b.textContent=label;
 b.onclick=onClick;
 parent.append(b);
 return b;
}
function home(){
 const intro=getLesson('intro');
 view.innerHTML='<h1 id="home-heading" tabindex="-1">On parle yorùbá ?</h1><section class="panel"><h2 id="intro-title"></h2><p id="intro-description"></p><button class="primary" id="intro">Commencer la conversation →</button></section><div class="actions" aria-label="Mes séances"><button id="history">Historique des séances</button><button id="review" disabled>Reprendre mes mots</button></div><p id="history-status" role="status"></p><div class="cards" id="lessons"></div><p><small>Le micro sert à transcrire ta réponse avec ElevenLabs. Le texte de la séance sert aux relances et au bilan avec OpenAI.</small></p>';
 el('intro-title').textContent=intro.title;
 el('intro-description').textContent=intro.description.replace('ton partenaire','Folashade');
 button('intro',()=>start(intro.id));
 for(const lesson of LESSONS.filter(l=>l.id!==intro.id&&l.id!==reviewTheme)){
  const card=control(el('lessons'),'',()=>start(lesson.id));
  card.className='card';
  line(card,lesson.title+' ↗','strong');
  card.append(lesson.description);
 }
 button('history',()=>showHistory());
 if(isAdmin)el('history').parentElement.insertAdjacentHTML('beforeend','<a class="admin-link" href="/admin">Administration ↗</a>');
 const notice=el('history-status'), review=el('review');
 loadReview(review,notice);
}
function goHome(){
 if(session){
  if(!session.release&&session.turns.length&&
     !confirm('Quitter la séance en cours ? Tu peux la terminer d’abord pour garder le bilan.'))return;
  session.controller.abort();
  if(session.release)session.release();else release(session);
  session=null;
 }
 home();
 scrollTo(0,0);
 el('home-heading').focus({preventScroll:true});
}
function reviewSelection(entries){
 return reviewWords(entries).filter(w=>w.yo.length<=200&&w.fr.length<=200).slice(0,8)
  .map(({yo,fr,source})=>({yo,fr,source:source.slice(0,200)}));
}
async function loadReview(review,notice){
 try{
  const words=reviewSelection(await historyStore.list());
  review.disabled=!words.length;
  review.onclick=()=>start(reviewTheme,null,words);
  if(!words.length)notice.textContent='Tes mots à reprendre apparaîtront ici après un bilan.';
 }catch{notice.textContent='L’historique est indisponible dans ce navigateur.'}
}
const historyDate=new Intl.DateTimeFormat('fr-FR',{dateStyle:'long',timeStyle:'short'});
const historyMonth=new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric'});
const historySearch=text=>String(text??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
async function showHistory({query='',situation='',visible=12,scroll=0,opened}={}){
 view.innerHTML='<button class="back" id="home"><span aria-hidden="true">🏠</span> Accueil</button><h1 id="history-title" tabindex="-1">Historique des séances</h1><p>Les séances et les mots restent dans ce navigateur.</p><p id="history-status" role="status">Chargement…</p><div class="history-filters" id="history-filters" hidden><label>Rechercher<input id="history-search" type="search" placeholder="Un mot, une réponse…" autocomplete="off"></label><label>Situation<select id="history-theme"><option value="">Toutes les situations</option></select></label></div><p id="history-count" role="status"></p><section id="history-list" aria-label="Séances enregistrées"></section><div class="actions" id="history-more"></div><div class="actions" id="history-clear"></div>';
 button('home',goHome);
 scrollTo(0,0);
 el('history-title').focus({preventScroll:true});
 const notice=el('history-status'), list=el('history-list');
 try{
  let entries=await historyStore.list();
  if(!list.isConnected)return;
  notice.textContent=entries.length?'':'Aucune séance enregistrée.';
  if(!entries.length)return;
  const filters=el('history-filters'), clear=el('history-clear');
  filters.hidden=false;
  const search=el('history-search'), theme=el('history-theme'), count=el('history-count'), more=el('history-more');
  for(const id of new Set(entries.map(entry=>entry.theme))){
   const option=document.createElement('option');option.value=id;option.textContent=getLesson(id)?.title??'Conversation';theme.append(option);
  }
  search.value=query;
  if([...theme.options].some(option=>option.value===situation))theme.value=situation;
  let limit=visible,returnFocus;
  async function remove(confirmed,work){
   if(!confirmed)return;
   try{await work();if(list.isConnected){entries=await historyStore.list();render()}}
   catch{notice.textContent='La suppression a échoué. Tu peux réessayer.'}
  }
  function render(){
   list.replaceChildren();more.replaceChildren();
   filters.hidden=!entries.length;clear.hidden=!entries.length;
   const query=historySearch(search.value.trim()).split(/\s+/).filter(Boolean);
   const matches=entries.filter(entry=>{
    if(theme.value&&entry.theme!==theme.value)return false;
    const text=[getLesson(entry.theme)?.title,entry.report?.summary,
     ...(entry.report?.vocabulary??[]).flatMap(word=>[word.yo,word.fr,word.source]),
     ...entry.turns.flatMap(turn=>[turn.question,turn.translation,turn.answer])].join(' ');
    return query.every(word=>historySearch(text).includes(word));
   });
   count.textContent=matches.length+' séance'+(matches.length===1?'':'s')+(query.length||theme.value?' trouvée'+(matches.length===1?'':'s'):'');
   if(!matches.length){line(list,entries.length?'Aucune séance ne correspond à ta recherche.':'Aucune séance enregistrée.');return}
   let month='';
   for(const entry of matches.slice(0,limit)){
    const label=historyMonth.format(entry.date);
    if(label!==month){month=label;const heading=line(list,label,'h2');heading.className='history-month'}
    const row=document.createElement('article');row.className='history-card';row.dataset.theme=entry.theme;
    line(row,getLesson(entry.theme)?.title??'Conversation','h3');
    line(row,historyDate.format(entry.date)+' · '+entry.turns.length+' échange'+(entry.turns.length>1?'s':''),'small');
    line(row,entry.report?.summary??'Bilan indisponible pour cette séance.');
    const actions=document.createElement('div');actions.className='actions';
    const open=control(actions,'Voir le bilan',()=>{
     const fromHistory={query:search.value,situation:theme.value,visible:limit,scroll:scrollY,opened:entry.id};
     showReport(entry,{archived:true,fromHistory});
    });
    if(entry.id===opened)returnFocus=open;
    const removeEntry=control(actions,'Supprimer',()=>remove(confirm('Supprimer cette séance, ses mots et son audio éventuel ?'),()=>historyStore.remove(entry.id)));
    removeEntry.setAttribute('aria-label','Supprimer la séance du '+historyDate.format(entry.date));
    row.append(actions);list.append(row);
   }
   if(matches.length>limit)control(more,'Voir plus de séances',()=>{limit+=12;render()});
  }
  search.oninput=theme.onchange=()=>{limit=12;render()};
  control(el('history-clear'),'Effacer tout l’historique',()=>remove(confirm('Supprimer toutes tes séances, tes mots et leurs audios éventuels dans ce navigateur ?'),()=>historyStore.clear()));
  render();
  returnFocus?.focus({preventScroll:true});
  scrollTo(0,scroll);
 }catch{notice.textContent='L’historique est indisponible dans ce navigateur.'}
}
async function post(s,path,value,signal=s.controller.signal){
 const blob=value instanceof Blob;
 const headers={'Content-Type':blob?value.type:'application/json'};
 if(path==='listen'&&s.audioLeadIn)headers['X-Audio-Trim-Ms']=String(Math.round(s.audioLeadIn*1000));
 const r=await fetch('/'+path,{method:'POST',signal,headers,body:blob?value:JSON.stringify(value)});
 if(r.status===401){disconnect();throw Error('Ta session a expiré.')}
 if(!r.ok){
  const data=await r.json().catch(()=>({}));
  throw Object.assign(Error(data.error||'Le service a interrompu la requête. Tu peux réessayer.'),{code:data.code});
 }
 return r;
}
async function request(s,path,value,signal){
 const r=await post(s,path,value,signal);
 return path==='voice'?r.blob():r.json();
}
function status(text){el('status').textContent=text}
function action(label,fn){const b=el('action');b.hidden=false;b.textContent=label;b.onclick=fn}
function busy(text){status(text);el('action').hidden=true;el('skip').hidden=true}
function start(theme,question,words){
 const lesson=getLesson(theme);
 const s=session={id:crypto.randomUUID(),date:Date.now(),theme,words,keepAudio:false,turns:[],recordings:new Map(),questions:new Map(),q:question??(words?.length?null:lesson.opening),controller:new AbortController(),audio:new Audio(),phase:'setup',idle:false};
 view.innerHTML=`<div class="session-bar"><button id="end">Terminer la séance</button><span id="session-time">${sessionMinutes} min · jusqu’à ${maxTurns} échanges</span></div><section class="panel"><small id="lesson-title"></small><h2 id="yo" lang="yo"></h2><p class="translation" id="fr"></p><p id="status" role="status"></p><div class="actions"><button class="primary" id="action" hidden></button><button id="skip" hidden>Passer</button></div></section><p><label><input type="checkbox" id="keep-audio"> Conserver l’audio de cette séance dans ce navigateur</label><br><small>Tu pourras réécouter ta voix dans le bilan immédiat. Le texte et le bilan restent dans ton historique.</small></p><p id="last"></p>`;
 el('lesson-title').textContent=lesson.title;
 el('keep-audio').onchange=e=>{s.keepAudio=e.currentTarget.checked};
 button('end',()=>finish(s));button('skip',()=>submit(s,null));setup(s);
}
function startClock(s){
 const deadline=Date.now()+sessionMinutes*60000;
 const update=()=>{
  const left=Math.max(0,Math.ceil((deadline-Date.now())/1000));
  el('session-time').textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' restantes';
  if(left)return;
  clearInterval(s.clock);
  s.endNote='Le temps de séance est écoulé.';
  if(s.phase==='record'||s.phase==='upload')busy('Temps écoulé. Transcription de ta dernière réponse…');
  if(s.phase==='record'){
   clearInterval(s.meter);
   if(s.rec.state==='recording')s.rec.stop();
  }else if(s.phase!=='upload')finish(s);
 };
 s.clock=setInterval(update,1000);
 update();
}
async function setup(s){
 busy('Activation du micro…');
 try{
 const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
 if(session!==s){stream.getTracks().forEach(t=>t.stop());return}
 s.stream=stream;s.ctx=new AudioContext();await s.ctx.resume();
 if(session!==s)return;
 s.analyser=s.ctx.createAnalyser();s.analyser.fftSize=1024;s.ctx.createMediaStreamSource(stream).connect(s.analyser);
 startClock(s);
 if(s.q)await speak(s);else await next(s);
 }catch(e){if(session===s){release(s);status('Micro indisponible. Vérifie son autorisation dans ton navigateur.');action('Réessayer',()=>setup(s))}}
}
function stopListening(s){
 clearInterval(s.meter);clearTimeout(s.translate);clearTimeout(s.skip);
 if(s.rec?.state==='recording'){s.rec.onstop=null;s.rec.stop()}
}
function release(s){
 clearInterval(s.clock);stopListening(s);s.audio.onended=s.audio.onplaying=s.audio.onerror=null;s.audio.pause();s.audio.removeAttribute('src');s.audio.load();if(s.url)URL.revokeObjectURL(s.url);s.stream?.getTracks().forEach(t=>t.stop());s.ctx?.close().catch(()=>{});
}
async function speak(s){
 if(session!==s)return;
 const {audio}=s;
 const index=s.turns.length;
 let blob=s.questions.get(index);
 let loading=true, mediaFailed=false;
 s.phase='voice';
 busy('Folashade prépare sa réponse…');
 el('yo').textContent='';
 el('fr').textContent='';
 const active=()=>session===s&&s.phase==='voice';
 function prepare(url){
  audio.pause();
  if(s.url)URL.revokeObjectURL(s.url);
  mediaFailed=false;
  s.url=url;
  audio.src=url;
 }
 function reveal(){el('yo').textContent=s.q.yo}
 function fail(message){
  if(!active())return;
  loading=false;
  audio.pause();
  reveal();
  status(message);
  action('Réessayer l’audio',()=>speak(s));
  const skip=el('skip');
  skip.textContent='Continuer sans audio';
  skip.onclick=()=>listen(s);
  skip.hidden=false;
 }
 audio.onplaying=()=>{
  if(active()){
   reveal();
   busy('Folashade parle…');
  }
 };
 audio.onended=()=>{if(active())listen(s)};
 audio.onerror=()=>{
  if(!active())return;
  mediaFailed=true;
  if(!loading){
   s.questions.delete(index);
   fail('La réponse audio n’a pas pu être lue.');
  }
 };
 async function play(){
  const url=s.url;
  try{await audio.play()}
  catch(error){
   if(!active()||url!==s.url||error.name==='AbortError'||mediaFailed)return;
   reveal();
   status('La réponse audio est prête.');
   action('Écouter Folashade',play);
  }
 }
 try{
  if(!blob){
   const signal=AbortSignal.any([s.controller.signal,AbortSignal.timeout(30000)]);
   const response=await post(s,'voice',{text:s.q.yo,stream:true},signal);
   if(!active())return;
   const speech=await readSpeech(response,signal,prepare,play);
   if(!active())return;
   blob=speech.blob;
   if(!blob.size)throw Error('La réponse audio est vide.');
   s.questions.set(index,blob);
   loading=false;
   if(speech.streaming&&!mediaFailed)return;
  }
  loading=false;
  prepare(URL.createObjectURL(blob));
  await play();
 }catch(error){
  if(active()&&isPilotLimit(error))return finish(s,error.message);
  fail(error.name==='TimeoutError'?'La voix de Folashade met trop de temps à répondre.':error.message);
 }
}
function isPilotLimit(error){return ['pilot_personal_quota','pilot_shared_budget','pilot_audio_reserve'].includes(error.code)}
function retry(s,e,fn){
 if(session!==s)return;
 if(s.endNote||isPilotLimit(e))return finish(s,s.endNote||e.message);
 s.phase='retry';
 status(e.message);action('Réessayer',fn);
}
function listen(s){
 if(session!==s)return;
 s.phase='listen';status('À toi de parler. Tu as jusqu’à 45 secondes pour commencer.');const skip=el('skip');skip.hidden=false;skip.textContent='Passer';skip.onclick=()=>submit(s,null);
 const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
 if(!type){status('Ce navigateur ne prend pas en charge l’enregistrement. Essaie Safari ou Chrome.');return}
 const rec=s.rec=new MediaRecorder(s.stream,{mimeType:type});const chunks=[];let lastLoud=0,began=0;
 rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
 rec.onstop=()=>transcribe(s,new Blob(chunks,{type}));
 rec.start(250);
 const recorderStarted=performance.now();
 function begin(){
 if(s.phase!=='listen')return;
 s.phase='record';began=performance.now();s.audioLeadIn=Math.max(0,(began-recorderStarted)/1000-0.35);clearTimeout(s.translate);clearTimeout(s.skip);el('skip').hidden=true;
 status('Je t’écoute…');action('Envoyer ma réponse',stop);
 }
 function stop(){clearInterval(s.meter);if(rec.state==='recording')rec.stop()}
 action('Prendre la parole',begin);
 s.translate=setTimeout(()=>el('fr').textContent=s.q.fr,8000);
 s.skip=setTimeout(()=>{
  if(s.idle)return finish(s,'Séance terminée après deux questions sans réponse.');
  s.idle=true;
  submit(s,null);
 },answerWaitMs);
 const samples=new Float32Array(s.analyser.fftSize);
 s.meter=setInterval(()=>{
 s.analyser.getFloatTimeDomainData(samples);let power=0;for(const sample of samples)power+=sample*sample;
 const now=performance.now();
 if(Math.sqrt(power/samples.length)>0.023){begin();lastLoud=now}
 if(s.phase==='record'&&((lastLoud?now-lastLoud>2500:now-began>5000)||now-began>25000))stop();
 },65);
}
async function transcribe(s,blob){
 if(session!==s)return;
 s.phase='upload';busy(s.endNote?'Temps écoulé. Transcription de ta dernière réponse…':'Transcription de ta réponse…');
 try{
 const signal=AbortSignal.any([s.controller.signal,AbortSignal.timeout(55000)]);
 const {text}=await request(s,'listen',blob,signal);if(session!==s)return;
 if(!text?.trim()){
  if(s.endNote)return finish(s);
  s.phase='retry';
  status('Je n’ai pas entendu ta réponse.');action('Reprendre',()=>listen(s));return;
 }
 s.recordings.set(s.turns.length,{blob,offset:s.audioLeadIn});
 submit(s,text.trim());
 }catch(e){retry(s,e,()=>transcribe(s,blob))}
}
function submit(s,answer){
 stopListening(s);s.turns.push({question:s.q.yo,translation:s.q.fr,answer,skipped:answer===null});
 if(answer)s.idle=false;
 el('last').textContent=answer?'Ta dernière réponse · '+answer:'Question passée · '+s.q.fr;
 if(s.endNote||s.turns.length>=maxTurns)return finish(s);
 next(s);
}
async function next(s){
 s.phase='next';
 busy('Folashade réfléchit…');
 try{const q=await request(s,'next',{theme:s.theme,turns:s.turns,words:s.words});if(session!==s)return;s.q=q;await speak(s)}
 catch(e){retry(s,e,()=>next(s))}
}
function line(parent,text,tag='p'){const n=document.createElement(tag);n.textContent=text;parent.append(n);return n}
function finish(s,note=s.endNote){
 if(session!==s)return;
 s.endNote=note;
 session=null;s.controller.abort();release(s);
 showReport(s);
}
async function showReport(s,{archived=false,fromHistory}={}){
 const report=session={controller:new AbortController()};
 view.innerHTML='<nav class="report-nav" aria-label="Navigation du bilan"><button class="primary" id="back-history-top">← Retour à l’historique</button></nav><section class="recap-head"><small id="recap-title"></small><h1 id="recap-heading" tabindex="-1">Bilan de séance</h1><div id="report"></div></section><p id="save-status" role="status"></p><section id="rows" aria-label="Échanges de la séance"></section><section id="words" hidden></section><div class="actions"><button class="primary" id="back-history-bottom">← Retour à l’historique</button><button id="home"><span aria-hidden="true">🏠</span> Accueil</button></div>';
 el('recap-title').textContent=getLesson(s.theme)?.title??'Conversation';
 if(s.endNote)el('report').before(Object.assign(document.createElement('p'),{textContent:s.endNote}));
 scrollTo(0,0);
 el('recap-heading').focus({preventScroll:true});
 const saveStatus=el('save-status');
 const saved=!archived&&s.turns.length&&Promise.resolve().then(()=>historyStore.save(historyEntry(s,null))).then(()=>true,()=>{
  saveStatus.textContent='La séance n’a pas pu être enregistrée dans ce navigateur.';
  return false;
 });
 const player=new Audio();
 const urls=new Map();
 let playback=0;
 function leave(){
  report.controller.abort();
  playback++;
  player.pause();
  for(const url of urls.values())URL.revokeObjectURL(url);
  session=null;
 }
 report.release=leave;
 async function returnToHistory(){
  await saved;
  if(session!==report)return;
  leave();
  showHistory(fromHistory);
 }
 button('back-history-top',returnToHistory);
 button('back-history-bottom',returnToHistory);
 button('home',goHome);
 async function replay(key,source,notice,offset=0){
  const ticket=++playback;
  player.pause();
  notice.textContent='Chargement…';
  try{
   if(!urls.has(key)){
    const clip=await source();
    if(session!==report||ticket!==playback)return;
    urls.set(key,URL.createObjectURL(clip));
   }
   player.src=urls.get(key);
   player.currentTime=offset;
   await player.play();
  }catch(e){
   if(session===report&&ticket===playback){notice.textContent=e.message;return}
  }finally{
   if(notice.textContent==='Chargement…')notice.textContent='';
  }
 }
 const cards=new Map();
 function block(row,style,label){
  const part=document.createElement('section');
  part.className=style;
  line(part,label,'h3');
  row.append(part);
  return part;
 }
 for(const [i,t] of s.turns.entries()){
  const row=document.createElement('article');
  row.className='exchange';
  const top=document.createElement('div');
  top.className='exchange-head';
  line(top,'Échange '+String(i+1).padStart(2,'0'),'h2');
  const badge=document.createElement('span');
  badge.className='rating';
  badge.textContent=t.skipped?'↷  Question passée':archived?'Avis indisponible':'Analyse en cours';
  top.append(badge);
  row.append(top);
  const notice=document.createElement('small');
  notice.setAttribute('role','status');
  const partner=block(row,'partner','Folashade');
  line(partner,t.question);
  partner.lastChild.lang='yo';
  line(partner,t.translation,'small');
  control(partner,'▷  Réécouter la question',()=>replay('q'+i,()=>s.questions.get(i)??request(report,'voice',{text:t.question}),notice));
  if(t.skipped){
   if(getLesson(s.theme)&&(!archived||s.theme!==reviewTheme)){
    control(partner,'Reprendre cette question',()=>{leave();start(s.theme,{yo:t.question,fr:t.translation},s.words)});
   }
  }else{
   const mine=block(row,'learner','Ce que le micro a reconnu');
   line(mine,t.answer);
   const recording=s.recordings.get(i);
   if(recording)control(mine,'▷  Réécouter ma voix',()=>replay('mine'+i,()=>recording.blob,notice,recording.offset));
   control(mine,'▷  Écouter le texte reconnu',()=>replay('voice'+i,()=>request(report,'voice',{text:t.answer}),notice));
   cards.set(i,{row,badge,notice});
  }
  row.append(notice);
  el('rows').append(row);
 }
 function showFeedback(f){
  const {row,badge,notice}=cards.get(f.index);
  badge.className='rating '+f.status;
  badge.textContent={good:'✓  Bien formulé',partial:'◐  Presque',revise:'↻  À retravailler',unclear:'?  Transcription incertaine'}[f.status];
  const part=block(row,'coaching',f.status==='unclear'?'Une réponse possible à l’oral':'À dire à l’oral');
  const phrase=document.createElement('p');
  phrase.lang='yo';
  const model=f.model.normalize('NFC');
  const segments=f.highlights.map(h=>h.normalize('NFC')).filter(h=>h&&model.includes(h)).sort((a,b)=>b.length-a.length);
  let plain='';
  for(let i=0;i<model.length;){
   const match=segments.find(h=>model.startsWith(h,i));
   if(!match){plain+=model[i++];continue}
   phrase.append(plain);plain='';
   const mark=document.createElement('mark');mark.textContent=match;phrase.append(mark);i+=match.length;
  }
  phrase.append(plain);part.append(phrase);
  line(part,f.note,'small');
  if(typeof f.oralCue==='string'&&f.oralCue.trim()){
   line(part,'Repère de prononciation','h3');
   line(part,f.oralCue,'small');
  }
  control(part,'▷  Écouter le modèle oral',()=>replay('model'+f.index,()=>request(report,'voice',{text:f.model}),notice));
 }
 function showResult(r){
  el('report').replaceChildren();
  line(el('report'),r.summary);
  r.feedback.forEach(showFeedback);
  if(r.vocabulary.length){
   const words=el('words');words.hidden=false;
   line(words,'Ton vocabulaire à retenir','h2');
   for(const v of r.vocabulary){
    const entry=document.createElement('div');entry.className='word';
    line(entry,v.source,'small');line(entry,v.yo,'strong').lang='yo';line(entry,v.fr,'span');words.append(entry);
   }
  }
 }
 if(!s.turns.some(t=>t.answer)){
  line(el('report'),s.turns.length?'Choisis une question pour la reprendre à voix haute.':'La séance s’est terminée avant le premier échange.');
  return;
 }
 if(archived){
  if(s.report)showResult(s.report);
  else line(el('report'),'Aucun bilan n’a été enregistré pour cette séance.');
  return;
 }
 async function load(){
  el('report').textContent='Préparation du bilan…';
  try{
   const r=await request(report,'report',{theme:s.theme,turns:s.turns,words:s.words});
   if(await saved){
    try{await historyStore.saveReport(s.id,r)}
    catch{saveStatus.textContent='Le bilan n’a pas pu être ajouté à l’historique.'}
   }
   if(session===report)showResult(r);
  }catch(e){if(session===report){
   for(const {badge} of cards.values())badge.textContent='Avis indisponible';
   el('report').textContent=e.message+' ';
   if(!isPilotLimit(e))control(el('report'),'Recalculer le bilan',load);
  }}
 }
 await load();
}
function disconnect(){
 if(session){
  session.controller.abort();
  if(session.release)session.release();else release(session);
  session=null;
 }
 view.replaceChildren();
 location.replace('/login');
}
async function init(){
 try{
  const response=await fetch('/session',{cache:'no-store'});
  if(response.status===401){location.replace('/login');return}
  if(!response.ok)throw Error();
  const auth=await response.json();
  if(auth.pilot&&(typeof auth.accountId!=='string'||!auth.accountId))throw Error();
  isAdmin=auth.admin===true;
  try{historyStore=await openHistory(auth.pilot?'pilot:'+auth.accountId:'local')}
  catch{historyStore=null}
  if(auth.pilot){
   const logout=el('logout');logout.hidden=false;
   let leaving=false;
   addEventListener('pageshow',e=>{if(e.persisted){view.replaceChildren();location.reload()}});
   if(typeof BroadcastChannel==='function'){
    authChannel=new BroadcastChannel('yoruba-partner-auth');
    authChannel.onmessage=({data})=>{if(data===auth.accountId)disconnect()};
   }
   logout.onclick=async()=>{
    if(leaving)return;
    leaving=true;logout.disabled=true;
    try{
     const result=await fetch('/logout',{method:'POST'});
     if(!result.ok&&result.status!==401)throw Error();
     authChannel?.postMessage(auth.accountId);
     disconnect();
    }catch{
     el('auth-status').textContent='La déconnexion a échoué. Tu peux réessayer.';
     logout.disabled=false;leaving=false;
    }
   };
  }
  el('brand-home').onclick=event=>{
   if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   event.preventDefault();
   goHome();
  };
  home();
 }catch{
  view.replaceChildren();
  line(view,'Impossible de vérifier ta session.');
  control(view,'Réessayer',init);
 }
}
init();
