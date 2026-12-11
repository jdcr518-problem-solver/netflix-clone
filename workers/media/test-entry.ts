// Local runtime fixture only. Production configuration points exclusively to index.ts.
import {handle,type Env} from './handler.ts';
export default {async fetch(request:Request,env:Env) {
  return handle(request,env,async()=>{
    const record=await env.MEDIA?.get('__fixture_record');
    if(!record?.body)throw Error('fixture unavailable');
    return JSON.parse(await new Response(record.body).text());
  });
}};
