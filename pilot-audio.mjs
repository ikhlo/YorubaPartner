import {execFile} from 'node:child_process';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';

const require=createRequire(import.meta.url);
let ffmpegPath='ffmpeg';
try { const bundled=require('ffmpeg-static'); if(bundled&&existsSync(bundled))ffmpegPath=bundled; } catch (e) { if(e.code!=='MODULE_NOT_FOUND')throw e; }

const MAX_SECONDS=90;
const BYTES_PER_SECOND=32000;
const FORMATS={'audio/webm':'matroska','audio/mp4':'mov','audio/ogg':'ogg'};
const error=(message,status)=>Object.assign(new Error(message),{status});
let active=0;

export async function normalizePilotAudio(raw,type,trimMs=0) {
 if(!Number.isInteger(trimMs)||trimMs<0||trimMs>45000)
  throw error('Début de l’enregistrement invalide.',400);
 if(active>=4)throw error('Plusieurs réponses sont en cours de traitement. Réessaie dans un instant.',503);
 active++;
 try{
  const decoded=await new Promise((resolve,reject)=>{
   const ffmpeg=execFile(ffmpegPath,[
    '-hide_banner','-loglevel','error','-max_alloc','16777216',
    '-protocol_whitelist','pipe','-threads','1','-f',FORMATS[type],'-i','pipe:0',
    '-map','0:a:0','-t',String(MAX_SECONDS+1),'-ac','1','-ar','16000',
    '-f','s16le','pipe:1'
   ],{encoding:'buffer',timeout:12000,killSignal:'SIGKILL',maxBuffer:(MAX_SECONDS+2)*BYTES_PER_SECOND},(failure,output)=>{
    if(failure?.code==='ENOENT')return reject(error('Le traitement audio est momentanément indisponible.',503));
    if(failure)return reject(error('Cet enregistrement n’a pas pu être lu.',400));
    resolve(output);
   });
   ffmpeg.stdin.on('error',()=>{});
   ffmpeg.stdin.end(raw);
  });
  if(decoded.length>MAX_SECONDS*BYTES_PER_SECOND)throw error('Enregistrement trop long (90 secondes maximum).',413);
  const pcm=decoded.subarray(trimMs*BYTES_PER_SECOND/1000);
  const seconds=Math.ceil(pcm.length/BYTES_PER_SECOND);
  if(!seconds)throw error('Enregistrement vide.',400);

  // Le fournisseur reçoit exactement les échantillons mesurés.
  const header=Buffer.alloc(44);
  header.write('RIFF',0);
  header.writeUInt32LE(pcm.length+36,4);
  header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16);
  header.writeUInt16LE(1,20);
  header.writeUInt16LE(1,22);
  header.writeUInt32LE(16000,24);
  header.writeUInt32LE(BYTES_PER_SECOND,28);
  header.writeUInt16LE(2,32);
  header.writeUInt16LE(16,34);
  header.write('data',36);
  header.writeUInt32LE(pcm.length,40);
  return {wav:Buffer.concat([header,pcm]),seconds};
 }finally{active--;}
}
