import assert from 'node:assert/strict';
import test from 'node:test';
import { installTvTitleFocus } from '../app/tv/title-focus.ts';

function fixture() {
  const previous = globalThis.MutationObserver;
  let callback, disconnected=false, pending, ready=false, overlay=false, pageKey='movie:1';
  globalThis.MutationObserver = class { constructor(update) { callback=update; } observe() {} disconnect() { disconnected=true; } };
  const button = { disabled:false, getClientRects:()=>[{}] };
  const attributes=new Set();let episodeMode=false,episodePlayable=true,primaryExists=true,episodeExists=true;
  const episode={querySelector:selector=>episodePlayable && (!selector.includes('data-tv-primary-ready') || ready) ? button : null};
  const season={disabled:false,getClientRects:()=>[{}]};
  const page = { getAttribute:()=>pageKey, hasAttribute:name=>attributes.has(name), querySelector:selector=>selector.includes('data-tv-episode-') ? episodeExists ? episode : null : selector.includes('data-tv-region="seasons"') || selector.includes('data-tv-key="watchlist"') ? season : selector.includes('data-tv-history-ready') ? ready ? {} : null : ready && primaryExists ? button : null };
  const doc = new EventTarget();
  doc.body={}; doc.defaultView={ location:{get hash(){return episodeMode?'#episodes':'';}},requestAnimationFrame:fn=>{ pending=fn;return 1; }, cancelAnimationFrame:()=>{ pending=undefined; } };
  doc.querySelector=selector=>selector==='[data-tv-title]' ? page : selector==='dialog[open],[aria-modal="true"]' && overlay ? {} : null;
  const focused=[];
  const dispose=installTvTitleFocus(doc, element=>focused.push(element));
  const flush=()=>{const current=pending;pending=undefined;current?.();};
  return { doc,button,season,focused,flush,ready:()=>{ready=true;callback();},emptySeason:()=>{episodeMode=true;episodeExists=false;callback();},unavailable:()=>{primaryExists=false;callback();},pending:value=>{if(value)attributes.add('data-tv-focus-pending');else attributes.delete('data-tv-focus-pending');callback();},restored:()=>{attributes.add('data-tv-focus-restored');callback();},episodeEntry:(playable=true)=>{episodeMode=true;episodePlayable=playable;callback();},changeTitle:()=>{pageKey='series:2';callback();},overlay:()=>{overlay=true;},mutate:()=>callback(),dispose,
    cleanup:()=>{dispose();globalThis.MutationObserver=previous;},disconnected:()=>disconnected };
}
test('TV title focus waits for history-ready Play and focuses only once per title',()=>{
  const f=fixture();try {f.flush();assert.equal(f.focused.length,0);f.ready();f.flush();assert.deepEqual(f.focused,[f.button]);f.mutate();f.flush();assert.equal(f.focused.length,1);f.changeTitle();f.flush();assert.equal(f.focused.length,2);}finally{f.cleanup();}
});
test('TV title focus never takes over after the viewer starts navigating',()=>{
  for(const event of ['keydown','pointerdown','wheel']) {const f=fixture();try {f.flush();f.doc.dispatchEvent(new Event(event));f.ready();f.flush();assert.equal(f.focused.length,0,event);}finally{f.cleanup();}}
});
test('TV title focus respects disabled actions and open dialogs',()=>{
  const f=fixture();try {f.ready();f.button.disabled=true;f.flush();assert.equal(f.focused.length,0);f.button.disabled=false;f.overlay();f.mutate();f.flush();assert.equal(f.focused.length,0);}finally{f.cleanup();}
});
test('turning TV mode off cancels pending title focus and observer updates',()=>{
  const f=fixture();try {f.ready();f.dispose();f.flush();assert.equal(f.focused.length,0);assert.equal(f.disconnected(),true);f.doc.dispatchEvent(new Event('keydown'));}finally{f.cleanup();}
});

test('title entry waits for history restoration and never overrides its restored target',()=>{
  const f=fixture();try {f.pending(true);f.ready();f.flush();assert.equal(f.focused.length,0);f.restored();f.pending(false);f.flush();assert.equal(f.focused.length,0);}finally{f.cleanup();}
});
test('episode page entry focuses the ready episode action or the season for an unavailable episode',()=>{
  const f=fixture();try {f.episodeEntry();f.flush();assert.equal(f.focused.length,0);f.ready();f.flush();assert.deepEqual(f.focused,[f.button]);}finally{f.cleanup();}
  const empty=fixture();try {empty.episodeEntry(false);empty.ready();empty.flush();assert.deepEqual(empty.focused,[empty.season]);}finally{empty.cleanup();}
  const upcoming=fixture();try {upcoming.unavailable();upcoming.ready();upcoming.flush();assert.deepEqual(upcoming.focused,[upcoming.season]);}finally{upcoming.cleanup();}
});

test('an empty season keeps episode-entry focus on its season even when the title can resume',()=>{
  const f=fixture();try{f.emptySeason();f.ready();f.flush();assert.deepEqual(f.focused,[f.season]);}finally{f.cleanup();}
});
