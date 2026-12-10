export async function checkDatabaseRole(client:{query(text:string,values?:unknown[]):Promise<{rows:Record<string,any>[]}>}, access:'reader'|'operator') {
  const expected='streamframe_'+access;
  const {rows}=await client.query(`SELECT
    pg_has_role(current_user,$1::name,'USAGE') AND
    NOT EXISTS (SELECT FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER')
      AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
        OR r.rolname NOT IN (current_user,$1::name))) AND
    NOT has_schema_privilege(current_user,'streamframe','CREATE') AND
    has_table_privilege(current_user,'streamframe.playback_records','SELECT') AND
    NOT has_table_privilege(current_user,'streamframe.audit_events','DELETE,TRUNCATE,TRIGGER') AND
    NOT has_any_column_privilege(current_user,'streamframe.audit_events','UPDATE') AND
    CASE WHEN $2::boolean THEN
      NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='streamframe' AND c.relkind IN ('r','p','v','m','f') AND (
          has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
          has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES') OR
          (c.relname<>'playback_records' AND has_any_column_privilege(current_user,c.oid,'SELECT'))))
    ELSE has_table_privilege(current_user,'streamframe.sources','UPDATE') END AS allowed`,[expected,access==='reader']);
  if(rows[0]?.allowed!==true) throw new Error('Database account privileges do not match the runtime role.');
}
