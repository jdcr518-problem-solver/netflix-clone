import {GetObjectCommand, HeadObjectCommand, S3Client} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import type {MediaOrigin} from '../../lib/delivery/gateway.ts';
import {b2Origin} from '../../lib/delivery/ticket.ts';

export interface B2Config {
  STREAMFRAME_B2_REGION?:string;
  STREAMFRAME_B2_BUCKET?:string;
  STREAMFRAME_B2_KEY_ID?:string;
  STREAMFRAME_B2_APPLICATION_KEY?:string;
}

export function b2Delivery(env:B2Config,signal:AbortSignal,fetcher=fetch) {
  const region=env.STREAMFRAME_B2_REGION;
  const endpoint=b2Origin(region);
  const bucket=env.STREAMFRAME_B2_BUCKET;
  const accessKeyId=env.STREAMFRAME_B2_KEY_ID;
  const secretAccessKey=env.STREAMFRAME_B2_APPLICATION_KEY;
  if(!endpoint || !bucket || !/^[a-z0-9][a-z0-9-]{4,62}$/.test(bucket) || !accessKeyId || !secretAccessKey)
    throw new Error('Incomplete private media configuration');
  const signer=new S3Client({endpoint,region,forcePathStyle:true,
    requestChecksumCalculation:'WHEN_REQUIRED',credentials:{accessKeyId,secretAccessKey}});
  const sign=(key:string,seconds:number,head=false)=>getSignedUrl(signer,
    head?new HeadObjectCommand({Bucket:bucket,Key:key}):new GetObjectCommand({Bucket:bucket,Key:key}),
    {expiresIn:seconds});
  const origin:MediaOrigin={async read(key,range,head) {
    const ext=/\.(m3u8|vtt)$/i.exec(key)?.[1].toLowerCase();
    if(!ext || range) throw {$metadata:{httpStatusCode:range?416:404}};
    const response=await fetcher(await sign(key,15,head),{
      method:head?'HEAD':'GET',redirect:'error',signal,cache:'no-store',
    });
    const size=response.headers.get('Content-Length');
    const length=Number(size);
    if(response.status!==200 || !size || !Number.isSafeInteger(length) || length<1 || length>2_000_000) {
      await response.body?.cancel();
      throw {$metadata:{httpStatusCode:response.status}};
    }
    return {body:response.body,length,type:ext==='m3u8'?'application/vnd.apple.mpegurl':'text/vtt'};
  }};
  return {origin,async issueTicket(key:string,expiresAt:number) {
    const now=Date.now();
    // SigV4 uses whole seconds. Never sign beyond the approved playback grant.
    const seconds=Math.min(15,Math.floor((expiresAt-now)/1000));
    if(seconds<1) throw {$metadata:{httpStatusCode:403}};
    return getSignedUrl(signer,new GetObjectCommand({Bucket:bucket,Key:key}),
      {expiresIn:seconds,signingDate:new Date(now)});
  }};
}
