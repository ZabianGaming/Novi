import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import { freshPGlite } from './fixtures/pglite.mjs';
const alice='11111111-1111-4111-8111-111111111111',bob='22222222-2222-4222-8222-222222222222';
const source='playlist_33333333-3333-4333-8333-333333333333';
const item={mediaType:'movie',mediaId:'123',title:'Example',imageUrl:null,year:'2026',overview:null};
test('public playlists preserve RLS, expose only opted-in titles and import atomic independent copies',async t=>{
 const db=freshPGlite();
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec(`set role ${id?'authenticated':'anon'}`);};
 const browse=async (id=null)=>(await db.query('select public.novi_public_playlists($1) as result',[id])).rows[0].result;
 const transfer=async(items,target=null,name='Copy')=>(await db.query('select public.novi_import_playlist($1::jsonb,$2,$3) as result',[JSON.stringify(items),target,name])).rows[0].result;
 try {
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,anon;grant execute on function auth.uid() to authenticated,anon;`);
  await db.query('insert into auth.users values($1),($2)',[alice,bob]);
  await db.exec(await readFile(new URL('../supabase/migrations/202610130001_personal_data.sql',import.meta.url),'utf8'));
  const migration=await readFile(new URL('../supabase/migrations/202610160001_public_playlists.sql',import.meta.url),'utf8');
  await db.exec(migration);await db.exec(migration);await as(alice);
  await db.query("insert into public.novi_playlists(id,user_id,name) values($1,$2,'Source')",[source,alice]);
  await db.query('select public.novi_set_playlist_item($1,$2::jsonb)',[source,JSON.stringify({...item,privateExtra:'not-public'})]);
  await t.test('private by default; opted-in reads omit owner IDs and unknown JSON fields',async()=>{
   await as(bob);assert.deepEqual(await browse(),[]);assert.deepEqual(await browse(source),[]);
   await as(alice);await db.query('update public.novi_playlists set is_public=true where id=$1',[source]);
   await as(bob);const rows=await browse(source);assert.equal(rows.length,1);assert.equal(rows[0].itemCount,1);assert.equal(rows[0].isOwn,false);
   assert.equal(rows[0].user_id,undefined);assert.equal(rows[0].items[0].privateExtra,undefined);
   assert.equal((await db.query('select * from public.novi_playlists')).rows.length,0);
   assert.equal((await db.query('select * from public.novi_playlist_items')).rows.length,0);
   assert.equal((await db.query('update public.novi_playlists set is_public=false where id=$1 returning id',[source])).rows.length,0);
  });
  let copy;
  await t.test('copy, merge and repeated merge deduplicate without overwriting existing metadata',async()=>{
   const result=await transfer([item]);copy=result.id;assert.equal(result.addedCount,1);
   assert.equal((await db.query('select is_public from public.novi_playlists where id=$1',[copy])).rows[0].is_public,false);
   assert.equal((await transfer([{...item,title:'Changed'},{...item,mediaType:'series'}],copy)).addedCount,1);
   assert.equal((await transfer([item],copy)).addedCount,0);
   const rows=(await db.query('select record from public.novi_playlist_items where playlist_id=$1',[copy])).rows;
   assert.equal(rows.length,2);assert.equal(rows.find(row=>row.record.mediaType==='movie').record.title,'Example');
  });
  await t.test('cross-owner imports fail; invalid later records roll back entire merge and new playlist',async()=>{
   assert.equal(await transfer([item],source),null);
   await assert.rejects(transfer([{...item,mediaId:'456'},{...item,mediaId:'789',title:''}],copy),/Invalid playlist item/);
   assert.equal((await db.query("select * from public.novi_playlist_items where media_id='456'")).rows.length,0);
   const before=(await db.query('select count(*)::int as n from public.novi_playlists')).rows[0].n;
   await assert.rejects(transfer([{...item,title:''}]),/Invalid playlist item/);
   assert.equal((await db.query('select count(*)::int as n from public.novi_playlists')).rows[0].n,before);
   await assert.rejects(transfer(Array.from({length:501},()=>item)),/500/);
  });
  await t.test('source edits, unpublishing and deletion never change a saved copy',async()=>{
   await as(alice);await db.query('select public.novi_set_playlist_item($1,$2::jsonb)',[source,JSON.stringify({...item,title:'New source name'})]);
   await db.query('update public.novi_playlists set is_public=false where id=$1',[source]);
   await as(bob);assert.deepEqual(await browse(source),[]);
   assert.equal((await db.query("select record->>'title' as title from public.novi_playlist_items where playlist_id=$1 and media_type='movie'",[copy])).rows[0].title,'Example');
   await as(alice);await db.query('delete from public.novi_playlists where id=$1',[source]);
   await as(bob);assert.equal((await db.query('select count(*)::int as n from public.novi_playlist_items where playlist_id=$1',[copy])).rows[0].n,2);
  });
  await t.test('anonymous clients cannot browse or import',async()=>{await as(null);await assert.rejects(browse(),/permission denied/);await assert.rejects(transfer([item]),/permission denied/);});
 } finally {await db.close();}
});
