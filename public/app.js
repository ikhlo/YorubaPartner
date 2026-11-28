const view=document.querySelector('main');
const lessons={
 intro:['Faire connaissance','Salue ton partenaire, présente-toi et parle de ta famille.','Báwo ni?','Comment vas-tu ?'],
 tastes:['Parler de ses goûts','Discute musique et cuisine à partir du cours du 16 novembre.','Ṣé o fẹ́ràn orin?','Est-ce que tu aimes la musique ?'],
 conflict:['Réagir à un reproche','Pose une limite ou excuse-toi avec les mots du 24 novembre.','O ń purọ́!','Tu mens !']
};
let session;
const el=id=>document.getElementById(id);
function button(id,fn){el(id).onclick=fn}
function home(){
 view.innerHTML='<h1>On parle yorùbá ?</h1><section class="panel"><small>Première rencontre</small><h2>Faire connaissance</h2><p>'+lessons.intro[1]+'</p><button class="primary" id="intro">Commencer la conversation →</button></section><div class="cards">'+['tastes','conflict'].map(k=>'<button class="card" id="'+k+'"><strong>'+lessons[k][0]+' ↗</strong>'+lessons[k][1]+'</button>').join('')+'</div><p><small>Le micro sert à transcrire ta réponse avec ElevenLabs. Le texte de la séance sert aux relances et au bilan avec OpenAI.</small></p>';
 for(const k of Object.keys(lessons))button(k,()=>start(k));
}
async function request(s,path,value){
 const blob=value instanceof Blob;
 const r=await fetch('/'+path,{method:'POST',signal:s.controller.signal,headers:{'Content-Type':blob?value.type:'application/json'},body:blob?value:JSON.stringify(value)});
 if(!r.ok)throw Error((await r.json()).error);
 return path==='voice'?r.blob():r.json();
}
function status(text){el('status').textContent=text}
function action(label,fn){const b=el('action');b.hidden=false;b.textContent=label;b.onclick=fn}
function busy(text){status(text);el('action').hidden=true;el('skip').hidden=true}
function start(theme,question){
 const s=session={theme,turns:[],recordings:new Map(),questions:new Map(),q:question??{yo:lessons[theme][2],fr:lessons[theme][3]},controller:new AbortController(),audio:new Audio(),phase:'setup'};
 view.innerHTML='<button class="back" id="end">Terminer la séance</button><section class="panel"><small>'+lessons[theme][0]+'</small><h2 id="yo" lang="yo"></h2><p class="translation" id="fr"></p><p id="status" role="status"></p><div class="actions"><button class="primary" id="action" hidden></button><button id="skip" hidden>Passer</button></div></section><p id="last"></p>';
 button('end',()=>finish(s));button('skip',()=>submit(s,null));setup(s);
}
async function setup(s){
 busy('Activation du micro…');
 try{
 const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
 if(session!==s){stream.getTracks().forEach(t=>t.stop());return}
 s.stream=stream;s.ctx=new AudioContext();await s.ctx.resume();
 if(session!==s)return;
 s.analyser=s.ctx.createAnalyser();s.analyser.fftSize=1024;s.ctx.createMediaStreamSource(stream).connect(s.analyser);
 await speak(s);
 }catch(e){if(session===s){release(s);status('Micro indisponible. Vérifie son autorisation dans ton navigateur.');action('Réessayer',()=>setup(s))}}
}
function stopListening(s){
 clearInterval(s.meter);clearTimeout(s.translate);clearTimeout(s.skip);
 if(s.rec?.state==='recording'){s.rec.onstop=null;s.rec.stop()}
}
function release(s){
 stopListening(s);s.audio.pause();if(s.url)URL.revokeObjectURL(s.url);s.stream?.getTracks().forEach(t=>t.stop());s.ctx?.close().catch(()=>{});
}
async function speak(s){
 if(session!==s)return;
 s.phase='voice';busy('Le partenaire prépare sa voix…');el('yo').textContent=s.q.yo;el('fr').textContent='';
 try{
 const blob=await request(s,'voice',{text:s.q.yo});if(session!==s)return;
 s.questions.set(s.turns.length,blob);
 if(s.url)URL.revokeObjectURL(s.url);s.audio.src=s.url=URL.createObjectURL(blob);s.audio.onended=()=>listen(s);
 const play=async()=>{try{busy('Ton partenaire parle…');await s.audio.play()}catch{if(session===s){status('La question est prête.');action('Écouter la question',play)}}};
 await play();
 }catch(e){retry(s,e,()=>speak(s))}
}
function retry(s,e,fn){if(session===s){status(e.message);action('Réessayer',fn)}}
function listen(s){
 if(session!==s)return;
 s.phase='listen';status('À toi de parler…');el('skip').hidden=false;
 const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
 if(!type){status('Ce navigateur ne prend pas en charge l’enregistrement. Essaie Safari ou Chrome.');return}
 const rec=s.rec=new MediaRecorder(s.stream,{mimeType:type});const chunks=[];let lastLoud=0,began=0;
 rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
 rec.onstop=()=>transcribe(s,new Blob(chunks,{type}));
 rec.start(250);
 const recorderStarted=performance.now();
 function begin(){
 if(s.phase!=='listen')return;
 s.phase='record';began=lastLoud=performance.now();s.audioLeadIn=Math.max(0,(began-recorderStarted)/1000-0.35);clearTimeout(s.translate);clearTimeout(s.skip);el('skip').hidden=true;
 status('Je t’écoute…');action('Envoyer ma réponse',stop);
 }
 function stop(){clearInterval(s.meter);if(rec.state==='recording')rec.stop()}
 action('Prendre la parole',begin);
 s.translate=setTimeout(()=>el('fr').textContent=s.q.fr,6000);
 s.skip=setTimeout(()=>submit(s,null),16000);
 const samples=new Float32Array(s.analyser.fftSize);
 s.meter=setInterval(()=>{
 s.analyser.getFloatTimeDomainData(samples);let power=0;for(const sample of samples)power+=sample*sample;
 const now=performance.now();
 if(Math.sqrt(power/samples.length)>0.023){begin();lastLoud=now}
 if(s.phase==='record'&&(now-lastLoud>1650||now-began>60000))stop();
 },65);
}
async function transcribe(s,blob){
 if(session!==s)return;
 s.phase='upload';busy('Transcription de ta réponse…');
 try{const {text}=await request(s,'listen',blob);if(session!==s)return;
 if(!text?.trim()){status('Je n’ai pas entendu ta réponse.');action('Reprendre',()=>listen(s));return}
 s.recordings.set(s.turns.length,{blob,offset:s.audioLeadIn});
 submit(s,text.trim());
 }catch(e){retry(s,e,()=>transcribe(s,blob))}
}
function submit(s,answer){
 stopListening(s);s.turns.push({question:s.q.yo,translation:s.q.fr,answer,skipped:answer===null});
 el('last').textContent=answer?'Ta dernière réponse · '+answer:'Question passée · '+s.q.fr;
 if(s.turns.length>=12)return finish(s);
 next(s);
}
async function next(s){
 busy('Ton partenaire réfléchit…');
 try{const q=await request(s,'next',{theme:s.theme,turns:s.turns});if(session!==s)return;s.q=q;await speak(s)}
 catch(e){retry(s,e,()=>next(s))}
}
function line(parent,text,tag='p'){const n=document.createElement(tag);n.textContent=text;parent.append(n)}
async function finish(s){
 session=null;s.controller.abort();release(s);
 const report=session={controller:new AbortController()};
 view.innerHTML='<section class="recap-head"><small>'+lessons[s.theme][0]+'</small><h1>Bilan de séance</h1><div id="report"></div></section><section id="rows" aria-label="Échanges de la séance"></section><section id="words" hidden></section><button class="primary" id="home">Choisir une situation</button>';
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
 button('home',()=>{leave();home()});
 function control(row,label,onClick){
  const b=document.createElement('button');
  b.textContent=label;
  b.onclick=onClick;
  row.append(b);
 }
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
  badge.textContent=t.skipped?'↷  Question passée':'Analyse en cours';
  top.append(badge);
  row.append(top);
  const notice=document.createElement('small');
  notice.setAttribute('role','status');
  const partner=block(row,'partner','Ton partenaire');
  line(partner,t.question);
  partner.lastChild.lang='yo';
  line(partner,t.translation,'small');
  control(partner,'▷  Réécouter la question',()=>replay('q'+i,()=>s.questions.get(i)??request(report,'voice',{text:t.question}),notice));
  if(t.skipped){
   control(partner,'Reprendre cette question',()=>{leave();start(s.theme,{yo:t.question,fr:t.translation})});
  }else{
   const mine=block(row,'learner','Toi · transcription');
   line(mine,t.answer);
   const recording=s.recordings.get(i);
   if(recording)control(mine,'▷  Réécouter ma voix',()=>replay('mine'+i,()=>recording.blob,notice,recording.offset));
   control(mine,'▷  Écouter la transcription',()=>replay('voice'+i,()=>request(report,'voice',{text:t.answer}),notice));
   cards.set(i,{row,badge,notice});
  }
  row.append(notice);
  el('rows').append(row);
 }
 function showFeedback(f){
  const {row,badge,notice}=cards.get(f.index);
  badge.className='rating '+f.status;
  badge.textContent={good:'✓  Bien formulé',partial:'◐  Presque',revise:'↻  À retravailler',unclear:'?  Transcription incertaine'}[f.status];
  const part=block(row,'coaching',f.status==='unclear'?'Une réponse possible':'Formulation proposée');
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
  control(part,'▷  Écouter la formulation',()=>replay('model'+f.index,()=>request(report,'voice',{text:f.model}),notice));
 }
 if(!s.turns.some(t=>t.answer)){
  line(el('report'),s.turns.length?'Choisis une question pour la reprendre à voix haute.':'La séance s’est terminée avant le premier échange.');
  return;
 }
 async function load(){
 el('report').textContent='Préparation du bilan…';
 try{const r=await request(report,'report',{theme:s.theme,turns:s.turns});if(session!==report)return;
 el('report').replaceChildren();
 line(el('report'),r.summary);
 r.feedback.forEach(showFeedback);
 if(r.vocabulary.length){
  const words=el('words');words.hidden=false;
  line(words,'Ton vocabulaire à retenir','h2');
  for(const v of r.vocabulary){
   const entry=document.createElement('div');entry.className='word';
   line(entry,v.source,'small');line(entry,v.yo,'strong');entry.lastChild.lang='yo';line(entry,v.fr,'span');words.append(entry);
  }
 }
 }catch(e){if(session===report){
  for(const {badge} of cards.values())badge.textContent='Avis indisponible';
  el('report').textContent=e.message+' ';control(el('report'),'Recalculer le bilan',load);
 }}

 }await load();
}
home();
