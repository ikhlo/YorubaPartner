import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {normalizePilotAudio} from '../pilot-audio.mjs';

const ffmpeg=spawnSync('ffmpeg',['-version'],{stdio:'ignore'});

test('metered samples exactly match the WAV forwarded to speech recognition', {skip:ffmpeg.error?.code==='ENOENT'}, async()=>{
 function recording(seconds) {
  const result=spawnSync('ffmpeg',[
   '-hide_banner','-loglevel','error','-f','lavfi','-i','anullsrc=r=48000:cl=mono',
   '-t',String(seconds),'-c:a','libopus','-f','webm','pipe:1'
  ]);
  assert.equal(result.status,0,result.stderr?.toString());
  return result.stdout;
 }

 const {wav,seconds}=await normalizePilotAudio(recording(1.25),'audio/webm');
 assert.equal(seconds,2);
 assert.equal(wav.toString('ascii',0,4),'RIFF');
 assert.equal(wav.readUInt32LE(40),wav.length-44);
 assert.equal((wav.length-44)/32000,1.25);
 const trimmed=await normalizePilotAudio(recording(1.25),'audio/webm',500);
 assert.equal(trimmed.seconds,1);
 assert.equal(trimmed.wav.readUInt32LE(40),24000);
 await assert.rejects(normalizePilotAudio(recording(1.25),'audio/webm',1300),{status:400});
 await assert.rejects(normalizePilotAudio(recording(93),'audio/webm'),{status:413});
 await assert.rejects(normalizePilotAudio(Buffer.from('invalid'),'audio/webm'),{status:400});
});
