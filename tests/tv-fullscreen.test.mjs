import assert from 'node:assert/strict';
import test from 'node:test';
import { requestTvPlaybackFullscreen } from '../app/watch/tv-fullscreen.ts';
import { prepareLaunchedPlayback } from '../app/watch/playback-start.ts';

function fixture(tv=true) {
  const calls=[];
  const root={dataset:{noviTv:String(tv)}};
  const doc={documentElement:root,fullscreenElement:null};
  root.requestFullscreen=()=>{calls.push('request');doc.fullscreenElement=root;return Promise.resolve();};
  doc.exitFullscreen=()=>{calls.push('exit');doc.fullscreenElement=null;return Promise.resolve();};
  return {doc,root,calls};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('TV fullscreen is requested in the original Play callback before asynchronous acquisition',async()=>{
  const f=fixture();let release;
  const result=await prepareLaunchedPlayback(()=>{f.calls.push('prime');release=requestTvPlaybackFullscreen(f.doc);},async()=>{assert.deepEqual(f.calls,['prime','request']);f.calls.push('acquire');return '/watch/1/0';},async()=>({ready:true}),new AbortController().signal);
  assert.equal(result.delivery.ready,true);release();await settle();assert.deepEqual(f.calls,['prime','request','acquire','exit']);
});
test('desktop/mobile and preexisting fullscreen are left unchanged',async()=>{
  for(const tv of [false,true]) {const f=fixture(tv);if(tv)f.doc.fullscreenElement=f.root;requestTvPlaybackFullscreen(f.doc)();await settle();assert.deepEqual(f.calls,[]);}
});
test('missing, synchronously denied, and asynchronously denied fullscreen never prevent preparation',async()=>{
  for(const request of [undefined,()=>{throw Error('denied');},()=>Promise.reject(Error('denied'))]) {const f=fixture();f.root.requestFullscreen=request;let release;const result=await prepareLaunchedPlayback(()=>{release=requestTvPlaybackFullscreen(f.doc);},async()=>'/watch/1/0',async()=>({ready:true}),new AbortController().signal);assert.equal(result.delivery.ready,true);release();await settle();assert.deepEqual(f.calls,[]);}
});
test('closing while the fullscreen request is pending exits after a late success',async()=>{
  const f=fixture();let finish;
  f.root.requestFullscreen=()=>new Promise(resolve=>{finish=()=>{f.doc.fullscreenElement=f.root;resolve();};});
  const release=requestTvPlaybackFullscreen(f.doc);release();finish();await settle();assert.deepEqual(f.calls,['exit']);release();assert.deepEqual(f.calls,['exit']);
});
test('cleanup does not exit another element and contains exit errors',async()=>{
  const f=fixture();const release=requestTvPlaybackFullscreen(f.doc);await settle();f.doc.fullscreenElement={};release();assert.deepEqual(f.calls,['request']);
  const broken=fixture();const close=requestTvPlaybackFullscreen(broken.doc);await settle();broken.doc.exitFullscreen=()=>Promise.reject(Error('denied'));close();await settle();
});
test('legacy WebKit fullscreen handles a void-returning request and exit',async()=>{
  const f=fixture();delete f.root.requestFullscreen;delete f.doc.exitFullscreen;
  f.root.webkitRequestFullscreen=()=>{f.calls.push('webkit-request');f.doc.webkitFullscreenElement=f.root;};
  f.doc.webkitExitFullscreen=()=>{f.calls.push('webkit-exit');f.doc.webkitFullscreenElement=null;};
  const release=requestTvPlaybackFullscreen(f.doc);await settle();release();assert.deepEqual(f.calls,['webkit-request','webkit-exit']);
});
