// Read-only account inspection. No credentials or provider responses are printed.
export function validateHyperdrive(value) {
  if(value?.caching?.disabled!==true || value?.mtls?.sslmode!=='verify-full' ||
    value?.origin?.scheme!=='postgres' || !value.origin.host?.endsWith('.neon.tech'))
    throw Error('Hyperdrive must use uncached queries and verified TLS to Neon.');
}
export async function preflight(env=process.env,fetcher=fetch) {
  const account=env.CLOUDFLARE_ACCOUNT_ID,id=env.STREAMFRAME_HYPERDRIVE_ID;
  if(!/^[a-f0-9]{32}$/.test(account??'') || !/^[a-f0-9]{32}$/.test(id??'') || !env.CLOUDFLARE_API_TOKEN)
    throw Error('Missing private preflight configuration.');
  const response=await fetcher(`https://api.cloudflare.com/client/v4/accounts/${account}/hyperdrive/configs/${id}`,{
    headers:{Authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok) throw Error('Provider configuration check failed.');
  const data=await response.json();if(!data.success)throw Error('Provider configuration check failed.');
  validateHyperdrive(data.result);
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/preflight.mjs')) {
  preflight().then(()=>console.log('PASS: Hyperdrive query caching disabled; Neon origin TLS verified.'))
    .catch(()=>{console.error('FAIL: Hyperdrive preflight. Credentials and provider response withheld.');process.exitCode=1;});
}
