import pg from 'pg';
import {checkDatabaseRole} from '../../lib/database/role-check.ts';
import {validateRegistry} from '../../lib/registry-schema.ts';
import {handle,type Env} from './handler.ts';
export default {async fetch(request:Request & {cf?:{country?:string}},env:Env) {
  // Only provider-supplied metadata is trusted; ignore geographic HTTP headers.
  const country=/^[A-Z]{2}$/.test(request.cf?.country??'')&&!['XX','ZZ'].includes(request.cf!.country!)?request.cf!.country:undefined;
  return handle(request,env,async(id,kind,tmdbId)=>{
    // Hyperdrive owns origin TLS and pooling. Never reuse this connection for another invocation.
    const db=new pg.Client({connectionString:env.HYPERDRIVE.connectionString,connectionTimeoutMillis:5000,query_timeout:10000});
    try {
      await db.connect();
      await checkDatabaseRole(db,'reader');
      const result=await db.query("SELECT record FROM streamframe.playback_records WHERE kind=$1 AND tmdb_id=$2 AND record->>'id'=$3",[kind,tmdbId,id]);
      return validateRegistry({version:1,sources:result.rows.map(row=>row.record)},'tmdb')[0];
    } finally {await db.end().catch(()=>{});}
  },country);
}};
