import {serveMedia} from '../../lib/delivery/gateway.ts';
import type {RegistrySource} from '../../lib/registry-schema.ts';
import {r2Origin,type Bucket} from './r2.ts';
import {b2Delivery,type B2Config} from './b2.ts';
export interface Env extends B2Config {
  MEDIA?:Bucket;
  HYPERDRIVE:{connectionString:string};
  STREAMFRAME_DELIVERY_ORIGIN:string;
  STREAMFRAME_PLAYER_ORIGIN:string;
  STREAMFRAME_DELIVERY_KEY:string;
  HYPERDRIVE_CACHE_DISABLED:string;
}
export type Lookup=(id:string,kind:'movie'|'series',tmdbId:number)=>Promise<RegistrySource|undefined>;
function origin(value:string) {const url=new URL(value);if(url.protocol!=='https:'||url.origin!==value)throw Error();return value;}
export async function handle(request:Request,env:Env,lookup:Lookup,country?:string) {
  try {
    origin(env.STREAMFRAME_DELIVERY_ORIGIN);origin(env.STREAMFRAME_PLAYER_ORIGIN);
    if(!env.HYPERDRIVE?.connectionString || env.HYPERDRIVE_CACHE_DISABLED!=='true' ||
      !env.STREAMFRAME_DELIVERY_KEY || new TextEncoder().encode(env.STREAMFRAME_DELIVERY_KEY).length<32) throw Error();
    const useB2=Boolean(env.STREAMFRAME_B2_REGION || env.STREAMFRAME_B2_BUCKET ||
      env.STREAMFRAME_B2_KEY_ID || env.STREAMFRAME_B2_APPLICATION_KEY);
    const delivery=useB2?b2Delivery(env,request.signal):undefined;
    const media=delivery?.origin ?? (env.MEDIA && r2Origin(env.MEDIA,request.signal));
    if(!media) throw Error();
    return await serveMedia(request,{origin:env.STREAMFRAME_DELIVERY_ORIGIN,secret:env.STREAMFRAME_DELIVERY_KEY},
      media,env.STREAMFRAME_PLAYER_ORIGIN,country,lookup,delivery?.issueTicket);
  } catch {return new Response(null,{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
