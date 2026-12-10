import {serveMedia} from '../../lib/delivery/gateway.ts';
import type {RegistrySource} from '../../lib/registry-schema.ts';
import {r2Origin,type Bucket} from './r2.ts';
export interface Env {
  MEDIA:Bucket;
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
    if(!env.MEDIA || !env.HYPERDRIVE?.connectionString || env.HYPERDRIVE_CACHE_DISABLED!=='true' ||
      !env.STREAMFRAME_DELIVERY_KEY || new TextEncoder().encode(env.STREAMFRAME_DELIVERY_KEY).length<32) throw Error();
    return await serveMedia(request,{origin:env.STREAMFRAME_DELIVERY_ORIGIN,secret:env.STREAMFRAME_DELIVERY_KEY},
      r2Origin(env.MEDIA,request.signal),env.STREAMFRAME_PLAYER_ORIGIN,country,lookup);
  } catch {return new Response(null,{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
