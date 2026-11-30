import {handler} from '../server.mjs';

export default function(req,res) {
 const url=new URL(req.url,'http://localhost');
 const route=url.searchParams.get('route');
 req.url=route===null?'/__missing__':route==='__home'?'/':'/'+route;
 return handler(req,res);
}
