import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,mkdtemp,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {deliver,objectOrigin} from '../lib/media-delivery.ts';
import {byteRange,r2Origin} from '../workers/media/r2.ts';
import {validateHyperdrive,preflight} from '../workers/media/preflight.mjs';
import {mediaTicketType} from '../lib/delivery/ticket.ts';
const site='https://netflix-clone-beta-six.vercel.app';
const config={origin:'https://media.example.invalid',secret:'fixture-only-'.repeat(4)};
const group='1'.repeat(64),key=group+'/feature.mp4';
const entry={id:'fixture',enabled:true,target:{namespace:'tmdb',type:'movie',tmdbId:42},url:objectOrigin+'/'+key,format:'mp4',
  supplierRelease:{audio:[],durationSeconds:600,rights:{startsAt:'2020-01-01T00:00:00.000Z',expiresAt:'2099-01-01T00:00:00.000Z',distribution:'free-on-demand',territories:'worldwide',hostEnforcement:'dates'}}};
test('native workerd/R2: ranges, seeking, HLS, CORS, revocation and denied grants',async(t)=>{
  const output=await build({entryPoints:['workers/media/test-entry.ts'],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',external:['node:*']});
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:output.outputFiles[0].text,compatibilityDate:'2026-11-01',compatibilityFlags:['nodejs_compat'],
    r2Buckets:['MEDIA'],bindings:{HYPERDRIVE:{connectionString:'local-fixture'},HYPERDRIVE_CACHE_DISABLED:'true',STREAMFRAME_DELIVERY_KEY:config.secret,STREAMFRAME_DELIVERY_ORIGIN:config.origin,STREAMFRAME_PLAYER_ORIGIN:site}}));
  try {
    const bucket=await mf.getR2Bucket('MEDIA');
    await bucket.put('__fixture_record',JSON.stringify(entry));
    await bucket.put(key,Uint8Array.from({length:100},(_,i)=>i),{httpMetadata:{contentType:'video/mp4'}});
    const url=deliver(entry,undefined,config).url;
    const call=(range,method='GET')=>mf.dispatchFetch(url,{method,headers:{Origin:site,...(range?{Range:range}:{})}});
    for(const [range,start,end] of [['bytes=0-9',0,9],['bytes=70-',70,99],['bytes=-5',95,99],['bytes=90-999',90,99]]) {
      const response=await call(range);assert.equal(response.status,206);assert.equal(response.headers.get('content-range'),`bytes ${start}-${end}/100`);
      assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],Array.from({length:end-start+1},(_,i)=>start+i));
    }
    for(const range of ['bytes=100-','bytes=-0','bytes=9-2','bytes=0-1,4-5','bytes=999999999999999999999-'])assert.equal((await call(range)).status,416);
    const head=await call('bytes=2-4','HEAD');assert.equal(head.status,206);assert.equal(head.headers.get('content-length'),'3');assert.equal(await head.text(),'');
    const full=await call();assert.equal(full.status,200);assert.equal(full.headers.get('cache-control'),'private, no-store');assert.equal((await full.arrayBuffer()).byteLength,100);
    assert.equal((await mf.dispatchFetch(url,{headers:{Origin:'https://attacker.invalid'}})).status,403);
    assert.equal((await call(undefined,'OPTIONS')).status,204);assert.equal((await call(undefined,'POST')).status,405);
    assert.equal((await mf.dispatchFetch(url+'?bypass=1')).status,403);
    t.mock.timers.enable({apis:['Date'],now:Date.now()-3600000});
    const expired=deliver(entry,undefined,config).url;t.mock.timers.reset();
    assert.equal((await mf.dispatchFetch(expired)).status,403);
    assert.equal((await mf.dispatchFetch(deliver(entry,undefined,{...config,secret:'wrong'.repeat(10)}).url)).status,403);
    await bucket.put('__fixture_record',JSON.stringify({...entry,enabled:false}));assert.equal((await call()).status,403);
    await bucket.put('__fixture_record',JSON.stringify({...entry,updatedAt:'2030-01-01T00:00:00Z'}));assert.equal((await call()).status,403);
    await bucket.delete('__fixture_record');assert.equal((await call()).status,503);
    const hls={...entry,format:'hls',url:objectOrigin+'/'+group+'/main.m3u8'};
    await bucket.put('__fixture_record',JSON.stringify(hls));
    const master=deliver(hls,undefined,config).url;
    for(const name of ['main.m3u8','high.m3u8','audio.m3u8','segment.ts','audio.aac','en.vtt']) {
      await bucket.put(group+'/'+name,'fixture');const response=await mf.dispatchFetch(new URL(name,master));assert.equal(response.status,200);await response.text();
    }
    assert.equal((await mf.dispatchFetch(new URL('missing.ts',master))).status,404);
    await bucket.put('__fixture_record',JSON.stringify({...hls,enabled:false}));assert.equal((await mf.dispatchFetch(new URL('segment.ts',master))).status,403);
  } finally {await mf.dispose();}
});
test('production Worker bundle loads in workerd and fails closed without approved configuration',async()=>{
  await mkdir('scratch',{recursive:true});const out=await mkdtemp(resolve('scratch/worker-bundle-'));
  await promisify(execFile)(process.execPath,['node_modules/wrangler/bin/wrangler.js','deploy','--dry-run','--config','workers/media/wrangler.jsonc','--outdir',out],{env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_LOG_PATH:join(out,'wrangler.log')},windowsHide:true,timeout:60000});
  const bundled=await readFile(join(out,'index.js'),'utf8');
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:bundled,compatibilityDate:'2026-11-01',compatibilityFlags:['nodejs_compat']}));
  try {assert.equal((await mf.dispatchFetch(config.origin+'/v1/unsigned')).status,503);}
  finally {await mf.dispose();}
});
test('native workerd issues short B2 HLS tickets only for same-site requests with current grants',async()=>{
  const output=await build({entryPoints:['workers/media/test-entry.ts'],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',external:['node:*']});
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:output.outputFiles[0].text,
    compatibilityDate:'2026-11-01',compatibilityFlags:['nodejs_compat'],
    r2Buckets:['MEDIA'],bindings:{HYPERDRIVE:{connectionString:'local-fixture'},HYPERDRIVE_CACHE_DISABLED:'true',
      STREAMFRAME_DELIVERY_KEY:config.secret,STREAMFRAME_DELIVERY_ORIGIN:config.origin,STREAMFRAME_PLAYER_ORIGIN:site,
      STREAMFRAME_B2_REGION:'us-east-005',STREAMFRAME_B2_BUCKET:'test-bucket',
      STREAMFRAME_B2_KEY_ID:'test-key-id',STREAMFRAME_B2_APPLICATION_KEY:'test-key-value'}}));
  try {
    const bucket=await mf.getR2Bucket('MEDIA');
    const hls={...entry,format:'hls',url:objectOrigin+'/'+group+'/main.m3u8'};
    await bucket.put('__fixture_record',JSON.stringify(hls));
    const segment=new URL('segment.ts',deliver(hls,undefined,config).url);
    const request=(url,headers,method='GET')=>mf.dispatchFetch(url,{method,headers});
    const ticket={Origin:site,Accept:mediaTicketType};
    const response=await request(segment,ticket);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-type'),mediaTicketType);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    const signed=new URL((await response.json()).url);
    assert.equal(signed.origin,'https://s3.us-east-005.backblazeb2.com');
    assert.equal(signed.pathname,`/test-bucket/${group}/segment.ts`);
    assert.equal(signed.searchParams.get('X-Amz-Expires'),'15');
    assert.match(signed.searchParams.get('X-Amz-Signature'),/^[a-f0-9]{64}$/);
    for(const headers of [{Accept:mediaTicketType},{...ticket,Origin:'https://other.invalid'},{Origin:site}])
      assert.equal((await request(segment,headers)).status,403);
    assert.equal((await request(segment,ticket,'HEAD')).status,403);
    assert.equal((await request(segment.href+'?extra=1',ticket)).status,403);
    assert.equal((await request(segment,{...ticket,Range:'bytes=0-1,5-6'})).status,416);
    await bucket.put('__fixture_record',JSON.stringify({...hls,enabled:false}));
    assert.equal((await request(segment,ticket)).status,403);
  } finally {await mf.dispose();}
});
test('R2 streaming propagates consumer cancellation and request abort without buffering',async()=>{
  for(const abort of [false,true]) {
    let cancelled=false;const controller=new AbortController();
    const bucket={head:async()=>({size:100,etag:'e'}),get:async()=>({size:100,etag:'e',body:new ReadableStream({pull(c){c.enqueue(new Uint8Array([1]));},cancel(){cancelled=true;}})})};
    const result=await r2Origin(bucket,controller.signal).read('key',undefined,false);
    const reader=result.body.getReader();await reader.read();
    if(abort)controller.abort();else await reader.cancel();
    await new Promise(r=>setTimeout(r,20));assert.equal(cancelled,true);
  }
});
test('Hyperdrive preflight rejects caching, weak TLS and unexpected origins without mutations',async()=>{
  const good={caching:{disabled:true},mtls:{sslmode:'verify-full'},origin:{scheme:'postgres',host:'ep-fixture.neon.tech'}};
  validateHyperdrive(good);
  for(const value of [{...good,caching:{disabled:false}},{...good,mtls:{sslmode:'require'}},{...good,origin:{scheme:'postgres',host:'other.invalid'}}])assert.throws(()=>validateHyperdrive(value));
  await preflight({CLOUDFLARE_ACCOUNT_ID:'1'.repeat(32),STREAMFRAME_HYPERDRIVE_ID:'2'.repeat(32),CLOUDFLARE_API_TOKEN:'fixture'},async(url,options)=>{
    assert.equal(new URL(url).hostname,'api.cloudflare.com');assert.equal(options.method,undefined);assert.equal(options.redirect,'error');
    return Response.json({success:true,result:good});
  });
  assert.throws(()=>byteRange('bytes=-0',10));
});
