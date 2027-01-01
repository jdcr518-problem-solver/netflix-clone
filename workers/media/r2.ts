import type {MediaOrigin} from '../../lib/delivery/gateway.ts';
export interface Bucket {
  head(key:string):Promise<{size:number;etag:string;httpMetadata?:{contentType?:string}}|null>;
  get(key:string,options?:{range?:{offset:number;length:number};onlyIf?:{etagMatches:string}}):Promise<{body?:ReadableStream<Uint8Array>;size:number;etag:string}|null>;
}
function failure(status:number):never {throw {$metadata:{httpStatusCode:status}};}
export function byteRange(value:string,size:number) {
  const match=/^bytes=(\d*)-(\d*)$/.exec(value);
  if(!match || !size || (!match[1]&&!match[2])) return failure(416);
  const a=match[1]?Number(match[1]):undefined,b=match[2]?Number(match[2]):undefined;
  if([a,b].some(n=>n!==undefined&&!Number.isSafeInteger(n))) return failure(416);
  const start=a===undefined?Math.max(0,size-(b??0)):a;
  const end=a===undefined?size-1:Math.min(b??size-1,size-1);
  if(start>=size || start>end || (a===undefined&&b===0)) return failure(416);
  return {offset:start,length:end-start+1};
}
export function r2Origin(bucket:Bucket,signal:AbortSignal):MediaOrigin {
  return {async read(key,range,head) {
    signal.throwIfAborted();
    const meta=await bucket.head(key); if(!meta) return failure(404);
    const part=range?byteRange(range,meta.size):undefined;
    signal.throwIfAborted();
    let body:ReadableStream<Uint8Array>|null=null;
    if(!head) {
      const object=await bucket.get(key,{range:part,onlyIf:{etagMatches:meta.etag}});
      if(!object) return failure(404);
      if(!object.body || object.etag!==meta.etag) return failure(503);
      if(signal.aborted) {await object.body.cancel();signal.throwIfAborted();}
      // pipeTo propagates downstream cancellation and request abort to R2.
      const pipe=new TransformStream<Uint8Array,Uint8Array>();
      void object.body.pipeTo(pipe.writable,{signal}).catch(()=>{});
      body=pipe.readable;
    }
    return {body,length:part?.length??meta.size,type:meta.httpMetadata?.contentType??'application/octet-stream',
      contentRange:part?`bytes ${part.offset}-${part.offset+part.length-1}/${meta.size}`:undefined};
  }};
}
