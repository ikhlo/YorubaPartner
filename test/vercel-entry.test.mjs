import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import test from 'node:test';
import entry from '../api/index.mjs';

test('Vercel entry routes the original path through the same checks', async t=>{
 const server=createServer(entry).listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>server.close());
 const send=(route,host='localhost:4173',method='GET',origin)=>new Promise((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port:server.address().port,path:'/api/index'+route,method,headers:{host,...(origin?{origin}:{})}},res=>{
   res.resume(); res.on('end',()=>resolve(res.statusCode));
  });
  req.on('error',reject); req.end();
 });
 assert.equal(await send('?route=healthz'),204);
 assert.equal(await send('?route=__home'),200);
 assert.equal(await send('?route=healthz','attacker.test'),403);
 assert.equal(await send('?route=voice','localhost:4173','POST','https://attacker.test'),403);
 assert.equal(await send(''),404);
});
