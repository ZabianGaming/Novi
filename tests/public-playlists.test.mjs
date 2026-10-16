import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createLocalD1} from '../services/local-d1.mjs';
import {createPlaylist,addPlaylistItem,setPlaylistPublic,getPlaylist,listPlaylists} from '../modules/playlists/store.ts';
import {browsePublicPlaylists,readPublicPlaylist,transferPlaylist} from '../modules/playlists/public.ts';
test('public transfers use a readable source, own destination and independent title snapshots',async()=>{
 const root=await mkdtemp(join(tmpdir(),'novi-public-'));const db=createLocalD1(join(root,'test.sqlite3'));const prev=globalThis.__NOVI_RUNTIME_BINDINGS__;
 globalThis.__NOVI_RUNTIME_BINDINGS__={DB:db};
 const item={mediaType:'movie',mediaId:'1',title:'One',imageUrl:null,year:'2026',overview:null};
 try {
  const source=await createPlaylist('alice','Shared');await addPlaylistItem('alice',source.id,item);
  await assert.rejects(readPublicPlaylist('bob',source.id),error=>error.status===404);
  await setPlaylistPublic('alice',source.id,true);
  assert.ok((await browsePublicPlaylists('bob')).some(row=>row.id===source.id));
  await assert.rejects(setPlaylistPublic('bob',source.id,false),error=>error.status===404);
  const copy=await transferPlaylist('bob',source.id,{source:'public'});assert.equal(copy.addedCount,1);assert.equal(copy.playlist.isPublic,false);
  await addPlaylistItem('alice',source.id,{...item,mediaId:'2',title:'Two'});
  assert.equal((await getPlaylist('bob',copy.playlist.id)).items.length,1);
  const merged=await transferPlaylist('bob',source.id,{source:'public',targetId:copy.playlist.id});assert.equal(merged.addedCount,1);
  assert.equal((await transferPlaylist('bob',source.id,{source:'public',targetId:copy.playlist.id})).addedCount,0);
  await assert.rejects(transferPlaylist('bob',source.id,{source:'mine'}),error=>error.status===404);
  await assert.rejects(transferPlaylist('bob',source.id,{source:'public',targetId:source.id}),error=>error.status===404);
  const single=await transferPlaylist('bob',source.id,{source:'public',item:{mediaType:'movie',mediaId:'2'},name:'Only two'});assert.equal(single.playlist.itemCount,1);
  await assert.rejects(transferPlaylist('bob',source.id,{source:'public',item:{mediaType:'movie',mediaId:'999'}}),error=>error.status===404);
  await setPlaylistPublic('alice',source.id,false);await assert.rejects(transferPlaylist('bob',source.id,{source:'public'}),error=>error.status===404);
  assert.equal((await listPlaylists('bob')).length,2);
 } finally {globalThis.__NOVI_RUNTIME_BINDINGS__=prev;db.close();await rm(root,{recursive:true,force:true});}
});
test('starter collections contain verified unique TVDB references and complete intended sets',async()=>{
 const groups=JSON.parse(await readFile(new URL('../modules/playlists/starter-collections.json',import.meta.url),'utf8'));
 assert.equal(groups.length,26);assert.equal(groups.find(row=>row.id==='collection_disney').items.length,64);assert.equal(groups.find(row=>row.id==='collection_harry-potter').items.length,8);
 const inputs=JSON.parse(await readFile(new URL('../scripts/starter-playlist-titles.json',import.meta.url),'utf8'));
 for(const expected of inputs){const actual=groups.find(group=>group.id===expected.id);assert.ok(actual,expected.name);assert.deepEqual(actual.items.map(item=>[item.title,Number(item.year)]),expected.titles.map(([title,year])=>[title,year]));}
 assert.equal(groups.find(row=>row.id==='collection_pixar').items.length,31);assert.equal(groups.find(row=>row.id==='collection_james-bond').items.length,25);
 for(const group of groups){assert.equal(new Set(group.items.map(item=>item.mediaId)).size,group.items.length);for(const item of group.items){assert.match(item.mediaId,/^[1-9]\d*$/);assert.equal(item.mediaType,'movie');assert.match(item.imageUrl,/^https:\/\//);}}
});
