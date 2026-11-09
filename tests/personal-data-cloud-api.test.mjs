import assert from 'node:assert/strict';
import test from 'node:test';

// Exercise the compiled production paths with cookie authentication and a mocked
// Supabase HTTP boundary. SQL/RLS itself is tested in the PGlite suite.
test('personal-data APIs use the authenticated JWT, never the admin key or local DB', async () => {
  const names = ['NOVI_AUTH_DISABLED_FOR_TESTS','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SECRET_KEY','NOVI_OWNER_EMAIL'];
  const env = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  Object.assign(process.env, { SUPABASE_URL:'https://fixture.supabase.co', SUPABASE_PUBLISHABLE_KEY:'fixture-publishable-key', SUPABASE_SECRET_KEY:'fixture-server-secret', NOVI_OWNER_EMAIL:'owner@example.com' });
  const userId = '11111111-1111-4111-8111-111111111111';
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${part({alg:'HS256',typ:'JWT'})}.${part({sub:userId,email:'owner@example.com',exp:Math.floor(Date.now()/1000)+3600,iat:Math.floor(Date.now()/1000),role:'authenticated',app_metadata:{},user_metadata:{}})}.${Buffer.from('fixture-signature').toString('base64url')}`;
  const session = { access_token:token,refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user:{id:userId,email:'owner@example.com'} };
  const cookie = `sb-fixture-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
  const calls = []; let missing = false; let searches = [];
  globalThis.fetch = async (input, options={}) => {
    const url = new URL(typeof input === 'string' ? input : input.url || String(input));
    assert.equal(url.origin,'https://fixture.supabase.co');
    const headers = new Headers(options.headers || input.headers);
    assert.equal(headers.get('authorization'),`Bearer ${token}`);
    assert.equal(headers.get('apikey'),'fixture-publishable-key');
    if (url.pathname === '/auth/v1/user') return Response.json(session.user);
    calls.push({url,body:options.body && JSON.parse(options.body)});
    if (missing) return Response.json({code:'PGRST205',message:'missing fixture'}, {status:404});
    if(url.pathname.endsWith('/novi_resume_preferences'))return Response.json({mode:'never',days:null,expiryEnabled:false});
    if(url.pathname.endsWith('/novi_save_resume_preferences')){const body=JSON.parse(options.body);return Response.json({mode:body.p_mode,days:body.p_days,expiryEnabled:false});}
    if (url.pathname.endsWith('/novi_recent_searches')) return Response.json(searches.map(query=>({query})));
    if (url.pathname.endsWith('/rpc/novi_update_recent_search')) {
      const body=JSON.parse(options.body); const same=query=>query.toLowerCase()===body.p_query.toLowerCase();
      searches=searches.filter(query=>!same(query));if(!body.p_remove) searches.unshift(body.p_query); searches=searches.slice(0,8);
      return Response.json(searches);
    }
    if (url.pathname.endsWith('/rpc/novi_save_listening_progress')) return new Response(null,{status:204});
    if (url.pathname.endsWith('/rpc/novi_save_progress')) return new Response(null,{status:204});
    if (url.pathname.endsWith('/rpc/novi_set_playlist_item')) return Response.json(false);
    if (url.pathname.endsWith('/rpc/novi_public_playlists')) return Response.json([{id:'playlist_33333333-3333-4333-8333-333333333333',name:'Shared',itemCount:1,isPublic:true,items:[{mediaType:'movie',mediaId:'123',title:'Example',year:'2026',imageUrl:null,overview:null}]}]);
    if (url.pathname.endsWith('/rpc/novi_import_playlist')) return Response.json({id:'playlist_fixture',addedCount:1});
    if (url.pathname.endsWith('/novi_playlists')) return Response.json([{id:'playlist_fixture',name:'Favorites',created_at:'2026-10-13T00:00:00Z',updated_at:'2026-10-13T00:00:00Z',novi_playlist_items:[{media_type:'movie',media_id:'123'}]}]);
    return Response.json([]);
  };
  try {
    const {default:worker} = await import('../dist/server/index.js?cloud-api');
    const request = (path,body,method=body?'PUT':'GET') => worker.fetch(new Request(`http://localhost${path}`,{method,headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),{ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});
    let response = await request('/api/v1/playback/progress');
    assert.equal(response.status,200,await response.clone().text());
    assert.equal((await response.json()).userId,userId);
    response = await request('/api/v1/watchlist'); assert.equal(response.status,200);
    response = await request('/api/v1/search-history?userId=another-user'); assert.equal(response.status,200); assert.deepEqual(await response.json(),{userId,queries:[]});
    response = await request('/api/v1/search-history',{query:' Dune ',expectedUserId:userId}); assert.equal(response.status,200); assert.deepEqual(await response.json(),{userId,queries:['Dune']});
    assert.deepEqual(calls.at(-1).body,{p_query:'Dune',p_remove:false});
    const historyCalls=calls.length;
    response=await request('/api/v1/search-history',{query:'Wrong owner',expectedUserId:'another-user'});assert.equal(response.status,409);assert.equal(calls.length,historyCalls);
    for(const body of [null,[],{query:'Valid'}, {query:'x',expectedUserId:userId}, {query:'a'.repeat(121),expectedUserId:userId},{query:'Valid',expectedUserId:userId,userId:'spoof'}]) {
      response=await request('/api/v1/search-history',body??'bad input');assert.equal(response.status,400);assert.equal(calls.length,historyCalls);
    }
    response=await request('/api/v1/search-history',{query:'dUNE',expectedUserId:userId},'DELETE');assert.equal(response.status,200);assert.deepEqual(await response.json(),{userId,queries:[]});
    const signedOut=await worker.fetch(new Request('http://localhost/api/v1/search-history'),{ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});assert.equal(signedOut.status,401);
    response = await request('/api/v1/playlists?mediaType=movie&mediaId=123'); assert.equal(response.status,200);
    const lists = await response.json(); assert.equal(lists.playlists[0].containsItem,true);
    response=await request('/api/v1/playlists/public');assert.equal(response.status,200);
    const publicPlaylists=(await response.json()).playlists;
    assert.ok(publicPlaylists.some(playlist=>playlist.publicKind==='movie'));
    assert.ok(publicPlaylists.some(playlist=>playlist.id==='collection_series_the_traitors'&&playlist.publicKind==='series'));
    response=await request('/api/v1/playlists/playlist_33333333-3333-4333-8333-333333333333/transfer',{source:'public'},'POST');assert.equal(response.status,201,await response.clone().text());assert.equal((await response.json()).addedCount,1);
    assert.ok(calls.some(call=>call.url.pathname.endsWith('/novi_import_playlist')&&call.body.p_items[0].mediaId==='123'&&call.body.p_target_id===null));
    const item = {key:'movie:123',tvdbId:123,mediaType:'movie',name:'Movie',year:null,positionSeconds:75,durationSeconds:300,completed:false,watchedAt:'2026-10-13T00:00:00.000Z'};
    const savesBeforePreview = calls.filter(call=>call.url.pathname.endsWith('/novi_save_progress')).length;
    response = await request('/api/v1/playback/progress',{...item,positionSeconds:59.99,expectedUserId:userId});
    assert.equal(response.status,200); assert.equal((await response.json()).state,'ignored');
    response = await request('/api/v1/playback/progress/bulk',{items:[{...item,positionSeconds:5}],removedKeys:[],expectedUserId:userId});
    assert.equal(response.status,200); assert.equal((await response.json()).saved,0);
    assert.equal(calls.filter(call=>call.url.pathname.endsWith('/novi_save_progress')).length,savesBeforePreview);
    response = await request('/api/v1/playback/progress/bulk',{items:[item],removedKeys:[],expectedUserId:userId}); assert.equal(response.status,200,await response.clone().text());
    assert.equal(calls.findLast(call=>call.url.pathname.endsWith('/novi_save_progress')).body.items[0].key,item.key);
    const tvProgress = body => worker.fetch(new Request('http://localhost/api/v1/tv/standalone?section=player&op=progress',{
      method:'POST',headers:{authorization:`Bearer ${token}`,origin:'null','content-type':'application/json'},body:JSON.stringify(body),
    }),{ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});
    for (const checkpoint of [
      {...item, playbackHref:'/watch/11/22', positionSeconds:12, explicitCheckpoint:true},
      {...item, playbackHref:'/watch/11/22', positionSeconds:300, completed:true},
    ]) {
      response=await tvProgress({...checkpoint,expectedUserId:userId});
      assert.equal(response.status,200,await response.clone().text());
      assert.equal(response.headers.get('access-control-allow-origin'),'null');
      assert.equal((await response.json()).state,'saved');
      const saved=calls.findLast(call=>call.url.pathname.endsWith('/novi_save_progress')).body.items[0];
      assert.equal(saved.positionSeconds,checkpoint.positionSeconds);
      assert.equal(saved.completed,checkpoint.completed);
      assert.equal(saved.explicitCheckpoint,checkpoint.explicitCheckpoint);
    }
    response=await tvProgress({...item,expectedUserId:'different-account'});
    assert.equal(response.status,409);
    for(const path of ['/api/v1/audiobooks/progress?bookId=OL123W','/api/v1/audiobooks/follows','/api/v1/audiobooks/bookmarks?bookId=OL123W']) assert.equal((await request(path)).status,200,path);
    const listening={bookId:'OL123W',title:'Book',author:'Author',coverUrl:null,assetId:'local-file',chapterIndex:2,positionSeconds:40,totalPositionSeconds:240,durationSeconds:1000,playbackRate:1.5,completed:false,updatedAt:'2026-10-13T00:00:00Z',expectedUserId:userId};
    response=await request('/api/v1/audiobooks/progress',listening);assert.equal(response.status,200,await response.clone().text());
    const listeningSave=calls.findLast(call=>call.url.pathname.endsWith('/novi_save_listening_progress'));assert.equal('assetId' in listeningSave.body.p_record,false);assert.equal(listeningSave.body.p_record.updatedAt,'2026-10-13T00:00:00.000Z');
    response=await request('/api/v1/audiobooks/progress',{...listening,expectedUserId:'bob'});assert.equal(response.status,409);
    const viewing={viewingId:'44444444-4444-4444-8444-444444444444',mediaKey:'movie:123',mediaType:'movie',mediaId:'123',metadata:{name:'Movie'},origin:'playback',firstObservedAt:'2026-10-17T12:00:00Z',lastObservedAt:'2026-10-17T12:01:00Z',completed:false};
    response=await request('/api/v1/viewing-history',{expectedUserId:userId,items:[viewing]},'POST');assert.equal(response.status,200,await response.clone().text());
    assert.equal(calls.at(-1).url.pathname,'/rest/v1/rpc/novi_record_viewings');assert.deepEqual(calls.at(-1).body,{p_items:[viewing]});
    response=await request(`/api/v1/viewing-history?expectedUserId=${userId}&limit=50`);assert.equal(response.status,200,await response.clone().text());
    assert.deepEqual(await response.json(),{userId,items:[],nextCursor:null});assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(calls.at(-1).body,{p_limit:51,p_before_at:null,p_before_id:null,p_media_key:null});
    const viewingCalls=calls.length;response=await request('/api/v1/viewing-history?expectedUserId=another-user');assert.equal(response.status,409);assert.equal(calls.length,viewingCalls);
    response=await worker.fetch(new Request(`http://localhost/api/v1/viewing-history?expectedUserId=${userId}`),{ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});assert.equal(response.status,401);
    const measured={viewing,streamId:'55555555-5555-4555-8555-555555555555',sequence:1,startedAt:'2026-10-17T12:00:00Z',endedAt:'2026-10-17T12:00:10Z'};
    response=await request('/api/v1/watch-time',{expectedUserId:userId,items:[measured]},'POST');assert.equal(response.status,200,await response.clone().text());assert.equal(calls.at(-1).url.pathname,'/rest/v1/rpc/novi_record_watch_time');assert.deepEqual(calls.at(-1).body,{p_items:[measured]});
    response=await request(`/api/v1/watch-time?expectedUserId=${userId}&from=2026-10-01&to=2026-10-18&key=movie:123`);assert.equal(response.status,200,await response.clone().text());assert.equal(response.headers.get('cache-control'),'private, no-store');assert.deepEqual(calls.at(-1).body,{p_from:'2026-10-01',p_to:'2026-10-18',p_media_key:'movie:123',p_viewing_id:null});
    response=await request('/api/v1/watch-time',{expectedUserId:userId,timeZone:'America/New_York'},'PUT');assert.equal(response.status,200,await response.clone().text());assert.deepEqual(calls.at(-1).body,{p_time_zone:'America/New_York'});
    const timeCalls=calls.length;
    for(const query of ['from=2026-02-30&to=2026-03-01','from=2026-10-18&to=2026-10-01','from=2025-01-01&to=2026-10-18','from=2026-10-01&to=2026-10-18&viewingId=bad','from=2026-10-01&to=2026-10-18&user_id=spoof'])assert.equal((await request(`/api/v1/watch-time?expectedUserId=${userId}&${query}`)).status,400);
    for(const bad of [{...measured,sequence:0},{...measured,positionSeconds:5},{...measured,endedAt:'2026-10-17T12:01:00Z'}])assert.equal((await request('/api/v1/watch-time',{expectedUserId:userId,items:[bad]},'POST')).status,400);
    assert.equal((await request('/api/v1/watch-time',{expectedUserId:userId,timeZone:'invalid'},'PUT')).status,400);
    assert.equal((await request('/api/v1/watch-time',{expectedUserId:'another-user',items:[measured]},'POST')).status,409);assert.equal(calls.length,timeCalls);
    response=await worker.fetch(new Request(`http://localhost/api/v1/watch-time?expectedUserId=${userId}&from=2026-10-01&to=2026-10-18`),{ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});assert.equal(response.status,401);
    const before = calls.length;
    response=await request(`/api/v1/resume-policy?expectedUserId=${userId}`);assert.equal(response.status,200);assert.deepEqual(await response.json(),{userId,mode:'never',days:null,expiryEnabled:false});
    response=await request('/api/v1/resume-policy',{expectedUserId:userId,mode:'days',days:42},'PUT');assert.equal(response.status,200);assert.equal((await response.json()).days,42);
    response=await request('/api/v1/resume-policy',{expectedUserId:userId,keys:['movie:123','book:OL123W']},'POST');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');
    for(const body of [{mode:'days',days:0},{mode:'days',days:3651},{mode:'days',days:1.5},{mode:'never',days:42},{mode:'days',days:null}])assert.equal((await request('/api/v1/resume-policy',{expectedUserId:userId,...body},'PUT')).status,400);
    assert.equal((await request('/api/v1/resume-policy',{expectedUserId:'another-user',mode:'never',days:null},'PUT')).status,409);
    assert.equal((await request('/api/v1/resume-policy',{expectedUserId:userId,keys:['bad']},'POST')).status,400);
    response=await worker.fetch(new Request(`http://localhost/api/v1/resume-policy?expectedUserId=${userId}`),{ASSETS:{fetch:async()=>new Response('',{status:404})}},{waitUntil(){},passThroughOnException(){}});assert.equal(response.status,401);
    const afterPreferenceCalls=calls.length;
    response = await request('/api/v1/playback/progress/bulk',{items:[item],removedKeys:[],expectedUserId:'another-user'}); assert.equal(response.status,409); assert.equal(calls.length,afterPreferenceCalls);assert.ok(afterPreferenceCalls>before);
    missing = true;
    response = await request('/api/v1/watchlist'); assert.equal(response.status,503); assert.match((await response.json()).detail,/SQL/);
    response = await request('/api/v1/search-history'); assert.equal(response.status,503); assert.match(response.headers.get('cache-control'),/no-store/);
    for (const call of calls.filter(call=>!call.url.pathname.includes('/rpc/'))) assert.equal(call.url.searchParams.get('user_id'),`eq.${userId}`);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) { if(env[name]===undefined) delete process.env[name]; else process.env[name]=env[name]; }
  }
});
