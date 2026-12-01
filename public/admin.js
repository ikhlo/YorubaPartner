const el=id=>document.getElementById(id);
const dashboard=el('dashboard');
const number=new Intl.NumberFormat('fr-FR');
const date=new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const statuses={active:'En cours',expired:'Expirée',revoked:'Révoquée'};
let invitations=[], pending, perInvitation;

const count=(value,singular,plural=singular+'s')=>number.format(value)+' '+(value===1?singular:plural);
const formatDate=value=>date.format(value*1000);
const searchKey=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();

function line(parent,tag,value,className){
 const item=document.createElement(tag);
 if(className)item.className=className;
 item.textContent=value;
 parent.append(item);
 return item;
}

function showBudget(name,{used,limit},unit){
 const meter=el(name+'-meter');
 el(name+'-used').textContent=count(used,unit);
 meter.hidden=!limit;
 if(limit){
  meter.max=limit;
  meter.value=Math.min(used,limit);
 }
 const remaining=Math.max(0,limit-used);
 el(name+'-remaining').textContent=limit
  ?count(remaining,unit)+' restant'+(remaining===1?'':'s')+' sur '+number.format(limit)
  :'Aucun budget disponible';
}

function inviteRow(invite){
 const row=document.createElement('tr');
 row.setAttribute('role','row');
 const title=line(row,'th','');
 title.scope='row';
 title.setAttribute('role','rowheader');
 line(title,'strong',invite.label);
 if(invite.owner)line(title,'span','Mon accès','own');
 line(title,'span',statuses[invite.status],'badge '+invite.status);
 line(title,'small','Échéance '+formatDate(invite.expires));

 function metric(label,value,detail){
  const cell=line(row,'td','');
  cell.setAttribute('role','cell');
  const mobileLabel=line(cell,'span',label,'mobile-label');
  mobileLabel.setAttribute('aria-hidden','true');
  line(cell,'span',value);
  if(detail)line(cell,'small',detail);
 }
 metric('Dernière activité',invite.lastUsage?formatDate(invite.lastUsage):'Non relevée',
        invite.lastLogin?'Connexion · '+formatDate(invite.lastLogin):'Connexion non relevée');
 metric('Pratique',count(invite.messages,'message'),count(invite.reports,'bilan'));
 const minutes=Math.floor(invite.audioSeconds/60);
 const seconds=invite.audioSeconds%60;
 const duration=minutes?minutes+' min '+seconds+' s':seconds+' s';
 metric('ElevenLabs',number.format(invite.audioCredits)+' / '+count(perInvitation.audioCredits,'crédit'),duration+' d’audio cumulé');
 metric('OpenAI',number.format(invite.llmCalls)+' / '+count(perInvitation.llmCalls,'appel'));
 return row;
}

function renderInvitations(){
 const query=searchKey(el('search').value);
 const status=el('status-filter').value;
 const results=invitations.filter(invite=>(!status||invite.status===status)&&searchKey(invite.label).includes(query));
 el('invite-rows').replaceChildren(...results.map(inviteRow));
 el('invites').hidden=!results.length;
 el('empty').hidden=!!results.length;
 el('result-count').textContent=count(results.length,'invitation affichée','invitations affichées');
}

async function refresh(){
 const button=el('refresh');
 const status=el('load-status');
 pending?.abort();
 const request=pending=new AbortController();
 button.disabled=true;
 status.textContent='Chargement du tableau de bord…';
 try{
  const response=await fetch('/admin/data',{cache:'no-store',signal:request.signal});
  if(response.status===401||response.status===403){
   dashboard.hidden=true;
   location.replace(response.status===401?'/login':'/');
   return;
  }
  if(!response.ok)throw new Error();
  const data=await response.json();
  if(request.signal.aborted)return;
  perInvitation=data.perInvitation;
  invitations=data.invitations.sort((a,b)=>
   Number(b.owner)-Number(a.owner)||
   Math.max(b.lastUsage,b.lastLogin)-Math.max(a.lastUsage,a.lastLogin)||
   a.label.localeCompare(b.label,'fr',{numeric:true})
  );
  const active=invitations.filter(invite=>invite.status==='active').length;
  const messages=invitations.reduce((total,invite)=>total+invite.messages,0);
  const reports=invitations.reduce((total,invite)=>total+invite.reports,0);
  el('active-invites').textContent=count(active,'code actif','codes actifs');
  el('activity-summary').textContent=count(messages,'message transcrit','messages transcrits')+
   ' · '+count(reports,'bilan généré','bilans générés');
  showBudget('audio',data.budget.audio,'crédit');
  showBudget('llm',data.budget.llm,'appel');
  el('tracking-note').textContent='Le détail par invitation est suivi depuis le '+formatDate(data.trackingSince)+
   '. La durée audio cumulée inclut aussi l’usage antérieur.';
  renderInvitations();
  dashboard.hidden=false;
  status.textContent='Mis à jour le '+date.format(new Date());
 }catch{
  if(!request.signal.aborted)status.textContent='Le tableau de bord n’a pas pu être actualisé. Tu peux réessayer.';
 }finally{
  if(pending===request)button.disabled=false;
 }
}

el('search').addEventListener('input',renderInvitations);
el('status-filter').addEventListener('change',renderInvitations);
el('refresh').addEventListener('click',refresh);
addEventListener('pagehide',event=>{
 if(event.persisted){
  pending?.abort();
  dashboard.hidden=true;
 }
});
addEventListener('pageshow',event=>{if(event.persisted)refresh()});
if(typeof BroadcastChannel==='function'){
 const authChannel=new BroadcastChannel('yoruba-partner-auth');
 authChannel.onmessage=()=>{
  dashboard.hidden=true;
  refresh();
 };
}
refresh();
