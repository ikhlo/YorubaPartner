import {openPilotStore} from './pilot.mjs';

try { process.loadEnvFile('.env.local') } catch (error) { if(error.code!=='ENOENT')throw error; }

const [command,value,...rest]=process.argv.slice(2);
if(rest.length||!['create','list','revoke'].includes(command)||(command==='list')!==(!value)){
 console.error('Usage: node pilot-admin.mjs create "élève 1" | list | revoke IDENTIFIANT');
 process.exitCode=1;
}else{
 let pilot;
 try{
  pilot=await openPilotStore(process.env);
  if(command==='create')console.log(JSON.stringify(await pilot.createInvite(value)));
  if(command==='list')console.table((await pilot.list()).map(invite=>({
   ...invite,expires:new Date(invite.expires*1000).toISOString()
  })));
  if(command==='revoke'&&!(await pilot.revoke(value)))throw new Error('Invitation active introuvable.');
 }catch(error){
  console.error(error.message);
  process.exitCode=1;
 }finally{await pilot?.close();}
}
