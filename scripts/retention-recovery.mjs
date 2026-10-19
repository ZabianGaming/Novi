// R22: read-only scoped export; restore rehearsals run ONLY in isolated PGlite.
import {createClient} from '@supabase/supabase-js';
import {PGlite} from '@electric-sql/pglite';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

export const TABLES=['novi_task_definitions','novi_job_runs','novi_task_history','novi_activity_records','novi_event_outbox','novi_event_consumers'];
export const PERSONAL_TABLES=['novi_viewing_preferences','novi_resume_epochs','novi_viewing_history','novi_watch_coverage','novi_playback_progress','novi_audiobook_progress'];
const migrations=['202610170004_job_queues.sql','202610170009_event_outbox.sql','202610170010_activity_diagnostics.sql'];
const sortKeys={novi_task_definitions:['task_key'],novi_event_consumers:['event_id','consumer']};
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
export const digest=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function safeNumbers(value){if(typeof value==='number')return Number.isFinite(value)&&(!Number.isInteger(value)||Number.isSafeInteger(value));if(value&&typeof value==='object')return Object.values(value).every(safeNumbers);return true;}
function validate(snapshot){
 if(snapshot?.version!==1||!/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(snapshot.serverId)||!snapshot.tables||Object.keys(snapshot.tables).length!==TABLES.length)throw new Error('Invalid recovery snapshot');
 for(const table of TABLES)if(!Array.isArray(snapshot.tables[table])||!safeNumbers(snapshot.tables[table])||snapshot.tables[table].some(row=>!row||row.server_id!==snapshot.serverId)||digest(snapshot.tables[table])!==snapshot.hashes?.[table])throw new Error('Snapshot scope or checksum mismatch');
}
export async function exportRecovery(client,serverId){
 if(!/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(serverId))throw new Error('Invalid server scope');
 const tables={},hashes={};const startedAt=new Date().toISOString();
 for(const table of TABLES){
  const count=async()=>{const result=await client.from(table).select('*',{head:true,count:'exact'}).eq('server_id',serverId).abortSignal(AbortSignal.timeout(20000));if(result.error)throw new Error('Recovery count read failed');return result.count;};
  const expected=await count();const rows=[];
  for(let offset=0;;offset+=500){let query=client.from(table).select('*').eq('server_id',serverId);for(const key of sortKeys[table]||['id'])query=query.order(key);const result=await query.range(offset,offset+499).abortSignal(AbortSignal.timeout(20000));if(result.error||!Array.isArray(result.data))throw new Error('Recovery page read failed');rows.push(...result.data);if(result.data.length<500)break;}
  const ids=new Set(rows.map(row=>(sortKeys[table]||['id']).map(key=>row[key]).join('\0')));
  if(expected!==rows.length||expected!==await count()||ids.size!==rows.length)throw new Error('Recovery export changed during paging; retry while quiet');
  tables[table]=rows;hashes[table]=digest(rows);
 }
 const snapshot={version:1,scope:'operational_server_tables_only',serverId,startedAt,finishedAt:new Date().toISOString(),consistency:'paged_not_transaction_snapshot',tables,hashes};validate(snapshot);return snapshot;
}
export async function verifyRecovery(snapshot){
 validate(snapshot);const db=new PGlite();
 try{
  await db.exec("set time zone 'UTC';create role anon;create role authenticated;create role service_role bypassrls;");
  for(const file of migrations)await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
  await db.exec('begin');const restored={};
  for(const table of TABLES){
   // Identifiers come exclusively from TABLES, never from the backup payload.
   if(snapshot.tables[table].length)await db.query(`insert into public.${table}${table==='novi_event_outbox'?' overriding system value':''} select * from jsonb_populate_recordset(null::public.${table},$1::jsonb)`,[JSON.stringify(snapshot.tables[table])]);
   const keys=sortKeys[table]||['id'];const rows=(await db.query(`select coalesce(jsonb_agg(to_jsonb(r) order by ${keys.join(',')}),'[]') as rows from public.${table} r`)).rows[0].rows;
   // REST orders UUID/text keys the same way PostgreSQL does; JSON keys themselves
   // are canonicalized before checking payload equality, not just row counts.
   if(digest(rows)!==snapshot.hashes[table])throw new Error(`Restored payload mismatch in ${table}`);
   restored[table]=rows.length;
  }
  const max=Number((await db.query('select max(stream_position) as n from novi_event_outbox')).rows[0].n||0);if(max)await db.query("select setval('novi_event_outbox_stream_position_seq',$1,true)",[max]);
  await db.exec('commit');return {verifiedAt:new Date().toISOString(),target:'isolated_in_memory_postgresql_only',serverId:snapshot.serverId,restored,fullPayloadChecksumsMatch:true,foreignKeyAndCheckConstraintsPassed:true};
 }finally{await db.close();}
}
export async function verifyPersonalRecovery(snapshot){
 if(snapshot?.version!==1||snapshot.scope!=='personal_resume_recovery_only'||!Array.isArray(snapshot.owners)||snapshot.owners.some(id=>typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id))||!snapshot.tables||Object.keys(snapshot.tables).length!==PERSONAL_TABLES.length)throw new Error('Invalid personal recovery snapshot');
 const keys={novi_viewing_preferences:['user_id'],novi_resume_epochs:['user_id','media_key'],novi_viewing_history:['user_id','viewing_id'],novi_watch_coverage:['user_id','stream_id','utc_day'],novi_playback_progress:['user_id','progress_key'],novi_audiobook_progress:['user_id','book_id']};
 for(const table of PERSONAL_TABLES)if(!Array.isArray(snapshot.tables[table])||!safeNumbers(snapshot.tables[table])||snapshot.tables[table].some(row=>!snapshot.owners.includes(row.user_id)))throw new Error('Invalid personal recovery scope');
 const db=new PGlite();try{
  await db.exec("set time zone 'UTC';create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;");
  for(const id of snapshot.owners)await db.query('insert into auth.users values($1)',[id]);
  for(const file of ['202610130001_personal_data.sql','202610130002_audiobook_personal_data.sql','202610180022_viewing_history.sql','202610180023_viewing_history_recording.sql','202610180024_watch_time.sql','202610180025_resume_expiry.sql'])await db.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
  const restored={};for(const table of PERSONAL_TABLES){
   if(snapshot.tables[table].length)await db.query(`insert into public.${table} select * from jsonb_populate_recordset(null::public.${table},$1::jsonb)`,[JSON.stringify(snapshot.tables[table])]);
   const rows=(await db.query(`select coalesce(jsonb_agg(to_jsonb(r) order by ${keys[table].join(',')}),'[]') rows from public.${table} r`)).rows[0].rows;
   if(digest(rows)!==digest(snapshot.tables[table]))throw new Error(`Restored payload mismatch in ${table}`);restored[table]=rows.length;
  }
  return {verifiedAt:new Date().toISOString(),target:'isolated_in_memory_postgresql_only',scope:snapshot.scope,restored,fullPayloadChecksumsMatch:true,foreignKeyAndCheckConstraintsPassed:true,authIdentities:'UUID_only_stubs_not_an_auth_backup'};
 }finally{await db.close();}
}
async function main(){
 const [mode,file]=process.argv.slice(2);if(!['export','verify','verify-personal'].includes(mode)||!file)throw new Error('Use: retention-recovery.mjs export|verify|verify-personal .novi/path.json.gz');
 const output=resolve(file);
 if(!output.startsWith(resolve('.novi')+'\\')&&!output.startsWith(resolve('.novi')+'/'))throw new Error('Use an ignored .novi output path');
 if(mode==='export'){
  const url=process.env.SUPABASE_URL,secret=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY,serverId=process.env.NOVI_SERVER_ID;if(!url||!secret||!serverId)throw new Error('Missing Supabase bootstrap configuration');
  const client=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});const snapshot=await exportRecovery(client,serverId);await mkdir(dirname(output),{recursive:true});const bytes=gzipSync(JSON.stringify(snapshot));await writeFile(output,bytes,{flag:'wx'});console.log(JSON.stringify({path:output,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),counts:Object.fromEntries(TABLES.map(table=>[table,snapshot.tables[table].length])),consistency:snapshot.consistency}));
 }else{const snapshot=JSON.parse(gunzipSync(await readFile(output)).toString('utf8'));const result=await (mode==='verify-personal'?verifyPersonalRecovery:verifyRecovery)(snapshot);await writeFile(output+'.verification.json',JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Retention recovery operation failed. No hosted mutation was attempted; inspect configuration/snapshot and retry with a new output path.');process.exitCode=1;});
