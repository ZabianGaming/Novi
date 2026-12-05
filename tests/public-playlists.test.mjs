import './fixtures/register.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {supabaseFixture} from './fixtures/supabase.mjs';
import {createPlaylist,addPlaylistItem,setPlaylistPublic,getPlaylist,listPlaylists} from '../modules/playlists/store.ts';
import {browsePublicPlaylists,readPublicPlaylist,transferPlaylist} from '../modules/playlists/public.ts';
import {matchingPlaylists} from '../app/catalog-search-view.ts';
import {playlistBanner} from '../modules/playlists/banner.ts';

test('curated TV playlists browse independently of movies and community and open through public search', async () => {
  const unavailableCommunity = async () => { throw new Error('Community storage unavailable'); };
  const series = await browsePublicPlaylists('viewer', unavailableCommunity, 'series');
  assert.ok(series.length > 0);
  assert.equal(new Set(series.map(row => row.id)).size, series.length);
  assert.ok(series.every(row => row.publicKind === 'series' && row.curated && row.itemCount >= 2));
  for (const row of series) {
    const { items } = await readPublicPlaylist('viewer', row.id, unavailableCommunity);
    assert.equal(items.length, row.itemCount);
    assert.equal(new Set(items.map(item => item.mediaId)).size, items.length, row.name);
    assert.ok(items.every(item => item.mediaType === 'series' && /^[1-9]\d*$/.test(item.mediaId)), row.name);
  }
  const [traitors] = matchingPlaylists('Traitors', series);
  assert.equal(traitors?.id, 'collection_series_the_traitors');
  const { items } = await readPublicPlaylist('viewer', traitors.id, unavailableCommunity);
  assert.ok(items.some(item => item.mediaId === '428163'));
  assert.ok(items.some(item => item.mediaId === '420543'));
  const movies = await browsePublicPlaylists('viewer', unavailableCommunity, 'movie');
  assert.ok(movies.length > 0);
  assert.ok(movies.every(playlist => playlist.publicKind === 'movie' && playlist.curated));
  assert.equal((await readPublicPlaylist('viewer', movies[0].id)).playlist.publicKind, 'movie');
  const community = await browsePublicPlaylists('viewer', async () => [{ id: 'playlist_shared', isPublic: true }], 'community');
  assert.deepEqual(community.map(({id, publicKind}) => [id, publicKind]), [['playlist_shared', 'community']]);
  await assert.rejects(browsePublicPlaylists('', unavailableCommunity, 'series'), error => error.status === 401);
});
test('public transfers use a readable source, own destination and independent title snapshots',async(t)=>{
 const supabase=await supabaseFixture();const restore=supabase.install();t.after(async()=>{restore();await supabase.close();});
 const alice='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',bob='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';await supabase.addUser(alice);await supabase.addUser(bob);
 const asAlice=(work)=>supabase.as(alice,work),asBob=(work)=>supabase.as(bob,work);
 const item={mediaType:'movie',mediaId:'1',title:'One',imageUrl:null,year:'2026',overview:null};
 const source=await asAlice(async()=>{const created=await createPlaylist(alice,'Shared');await addPlaylistItem(alice,created.id,item);return created;});
 await asBob(()=>assert.rejects(readPublicPlaylist(bob,source.id),error=>error.status===404));
 await asAlice(()=>setPlaylistPublic(alice,source.id,true));
 await asBob(async()=>{
  assert.ok((await browsePublicPlaylists(bob)).some(row=>row.id===source.id));
  await assert.rejects(setPlaylistPublic(bob,source.id,false),error=>error.status===404);
 });
 const copy=await asBob(()=>transferPlaylist(bob,source.id,{source:'public'}));assert.equal(copy.addedCount,1);assert.equal(copy.playlist.isPublic,false);
 await asAlice(()=>addPlaylistItem(alice,source.id,{...item,mediaId:'2',title:'Two'}));
 await asBob(async()=>{
  assert.equal((await getPlaylist(bob,copy.playlist.id)).items.length,1);
  const merged=await transferPlaylist(bob,source.id,{source:'public',targetId:copy.playlist.id});assert.equal(merged.addedCount,1);
  assert.equal((await transferPlaylist(bob,source.id,{source:'public',targetId:copy.playlist.id})).addedCount,0);
  await assert.rejects(transferPlaylist(bob,source.id,{source:'mine'}),error=>error.status===404);
  await assert.rejects(transferPlaylist(bob,source.id,{source:'public',targetId:source.id}),error=>error.status===404);
  const single=await transferPlaylist(bob,source.id,{source:'public',item:{mediaType:'movie',mediaId:'2'},name:'Only two'});assert.equal(single.playlist.itemCount,1);
  await assert.rejects(transferPlaylist(bob,source.id,{source:'public',item:{mediaType:'movie',mediaId:'999'}}),error=>error.status===404);
 });
 await asAlice(()=>setPlaylistPublic(alice,source.id,false));
 await asBob(async()=>{await assert.rejects(transferPlaylist(bob,source.id,{source:'public'}),error=>error.status===404);assert.equal((await listPlaylists(bob)).length,2);});
});

test('curated banners are landscape artwork from a movie actually in each playlist',async()=>{
 const groups=JSON.parse(await readFile(new URL('../modules/playlists/starter-collections.json',import.meta.url),'utf8'));
 const banners=JSON.parse(await readFile(new URL('../modules/playlists/starter-banners.json',import.meta.url),'utf8'));
 assert.deepEqual(Object.keys(banners).sort(),groups.map(group=>group.id).sort());
 for(const group of groups){const banner=banners[group.id];assert.ok(group.items.some(item=>item.mediaId===banner.mediaId&&item.mediaType===banner.mediaType),group.name);assert.match(banner.imageUrl,/^https:\/\/artworks\.thetvdb\.com\//);assert.ok(banner.width>=1280&&banner.height>=720&&banner.width/banner.height>=1.5&&banner.width/banner.height<=2.1);}
});

test('community banner lookup uses current members, bounded fallback and no poster substitution',async()=>{
 const items=Array.from({length:4},(_,index)=>({mediaId:String(index+1),mediaType:'movie',imageUrl:'https://example.com/poster.jpg'}));
 const calls=[];
 assert.equal(await playlistBanner(items,async(type,id)=>{calls.push([type,id]);return id===2?{imageUrl:'https://example.com/wallpaper.jpg'}:null;}),'https://example.com/wallpaper.jpg');
 assert.deepEqual(calls,[['movie',1],['movie',2]]);
 let attempts=0;assert.equal(await playlistBanner(items,async()=>{attempts++;return null;}),null);assert.equal(attempts,3);
 assert.equal(await playlistBanner(items,async()=>{throw new Error('Provider offline');}),null);
 assert.equal(await playlistBanner([],async()=>{throw new Error('Must not be called');}),null);
});
test('starter collections contain verified unique TVDB references and complete intended sets',async()=>{
 const groups=JSON.parse(await readFile(new URL('../modules/playlists/starter-collections.json',import.meta.url),'utf8'));
 assert.equal(groups.length,41);assert.equal(groups.find(row=>row.id==='collection_disney').items.length,64);assert.equal(groups.find(row=>row.id==='collection_harry-potter').items.length,8);
 const inputs=JSON.parse(await readFile(new URL('../scripts/starter-playlist-titles.json',import.meta.url),'utf8'));
 for(const expected of inputs){const actual=groups.find(group=>group.id===expected.id);assert.ok(actual,expected.name);assert.deepEqual(actual.items.map(item=>[item.title,Number(item.year)]),expected.titles.map(([title,year])=>[title,year]));}
 assert.equal(groups.find(row=>row.id==='collection_pixar').items.length,31);assert.equal(groups.find(row=>row.id==='collection_james-bond').items.length,25);
 const counts={pokemon:25,'dragon-ball':21,godzilla:38,'x-men':14,transformers:9,'star-trek':14,halloween:13,'friday-the-13th':12,'nightmare-on-elm-street':9,batman:9,'iron-man':3,thor:4,'captain-america':4,avengers:4,deadpool:3};
 for(const [id,count] of Object.entries(counts)) assert.equal(groups.find(row=>row.id===`collection_${id}`).items.length,count,id);
 const summaries=groups.map(row=>({...row,isPublic:true}));
 for(const [query,id] of Object.entries({Pokemon:'pokemon','Iron Man':'iron-man',Marvel:'marvel','Lord of the Rings':'middle-earth',Hobbit:'middle-earth',Batman:'batman','007':'james-bond',Deadpool:'deadpool'})) assert.ok(matchingPlaylists(query,summaries).some(row=>row.id===`collection_${id}`),query);
 assert.ok(!matchingPlaylists('Iron Man',summaries).some(row=>row.id==='collection_marvel'));
 for(const group of groups){assert.equal(new Set(group.items.map(item=>item.mediaId)).size,group.items.length);for(const item of group.items){assert.match(item.mediaId,/^[1-9]\d*$/);assert.equal(item.mediaType,'movie');assert.match(item.imageUrl,/^https:\/\//);}}
});
