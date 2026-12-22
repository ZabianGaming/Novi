import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import { freshPGlite } from './fixtures/pglite.mjs';

test('R23 owner release refuses changed candidates/preferences and enables only reviewed controls',async()=>{
 const db=freshPGlite();try{
  await db.exec(`create table novi_retention_controls(server_id text primary key,enabled_categories text[]);
   create table novi_resume_expiry_control(singleton boolean,enabled boolean);insert into novi_resume_expiry_control values(true,false);
   create table novi_viewing_preferences(resume_mode text);
   create table preview_fixture(data jsonb);insert into preview_fixture values('{"categories":[{"category":"jobs","eligible_count":1}]}');
   create function novi_retention_preview(text) returns jsonb language sql as $$select data from preview_fixture$$;`);
  const sql=(await readFile(new URL('../docs/archive/retention/retention-r23-enable.sql',import.meta.url),'utf8')).replaceAll('__SERVER_ID__','home');
  await assert.rejects(db.exec(sql),/preview changed/);await db.exec('rollback');
  assert.equal((await db.query('select count(*) n from novi_retention_controls')).rows[0].n,0);
  await db.exec(`update preview_fixture set data='{"categories":[{"category":"jobs","eligible_count":0}]}';insert into novi_viewing_preferences values('days')`);
  await assert.rejects(db.exec(sql),/resume preview changed/);await db.exec('rollback');
  assert.equal((await db.query('select enabled from novi_resume_expiry_control')).rows[0].enabled,false);
  await db.exec('delete from novi_viewing_preferences');await db.exec(sql);
  assert.deepEqual((await db.query('select * from novi_retention_controls')).rows,[{server_id:'home',enabled_categories:['jobs','activity','events']}]);
  assert.equal((await db.query('select enabled from novi_resume_expiry_control')).rows[0].enabled,true);
 }finally{await db.close();}
});
