import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import {readFile} from "node:fs/promises";
import ts from "typescript";
import {readTvMode,subscribeTvMode,tvModeEvent} from "../app/tv/mode.ts";
import {displayMode,displayModeEvent,isTvBrowser} from "../app/tv/navigation.ts";
import {isTvInterface} from "../app/tv/interface-model.ts";

test('TV snapshot subscribers observe published mode changes and dispose cleanly',()=>{
  const previous={window:globalThis.window,document:globalThis.document};const view=new EventTarget();let observed=[];
  try{
    globalThis.window=view;globalThis.document={documentElement:{dataset:{noviTv:'false'}}};
    const dispose=subscribeTvMode(()=>observed.push(readTvMode()));
    globalThis.document.documentElement.dataset.noviTv='true';view.dispatchEvent(new Event(tvModeEvent));
    globalThis.document.documentElement.dataset.noviTv='false';view.dispatchEvent(new Event(tvModeEvent));
    dispose();view.dispatchEvent(new Event(tvModeEvent));assert.deepEqual(observed,[true,false]);
  }finally{for(const key of ['window','document'])if(previous[key]===undefined)delete globalThis[key];else globalThis[key]=previous[key];}
});

test('root TV bridge follows client-side routes and preference changes without accumulating remotes',async()=>{
  let pathname='/movies',effect,cleanup,previousDeps,active=0,mode='auto',revalidations=0,reloads=0;const attributes={},listeners=new Map();
  const view={location:{pathname,reload(){reloads++;}},addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:type=>listeners.delete(type),dispatchEvent(){}};
  const dependencies={
    react:{useState:initial=>[initial,()=>{}],useEffect:(fn,deps)=>{if(!previousDeps||deps.some((value,index)=>value!==previousDeps[index])){effect=fn;previousDeps=[...deps];}}},'react/jsx-runtime':{jsx:()=>null},'next/navigation':{usePathname:()=>pathname},
    './tv/navigation':{displayMode,displayModeEvent,displayModeKey:'fixture',isTvBrowser},'./tv/interface-model':{isTvInterface},'./tv/mode':{tvModeEvent},
    './tv/home-cache':{refreshTvBrowse(){revalidations++;return pathname==='/tv';}},
    './tv/remote':{installTvRemote(){active++;return ()=>active--;}},'./tv/webos':{isInstalledWebos:()=>false},'./tv/recovery-screen':{TvExitPrompt:()=>null},
  };
  const environment={exports:{},window:view,document:{documentElement:{setAttribute:(key,value)=>attributes[key]=value}},navigator:{userAgent:'Chrome'},localStorage:{getItem:()=>mode},Event,require:name=>name.endsWith('.module.css')?{}:dependencies[name]};
  const code=ts.transpileModule(await readFile(new URL('../app/tv-browser.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;vm.runInNewContext(code,environment);
  for(const path of ['/movies','/tv','/tv/title/movie/42','/account']){
    pathname=path;view.location.pathname=path;effect=null;environment.exports.TvBrowserBridge();if(effect){cleanup?.();cleanup=effect();}
    assert.equal(active,isTvInterface(path)?1:0);assert.equal(attributes['data-novi-tv-interface'],String(isTvInterface(path)));
    listeners.get("pageshow")({persisted:false});listeners.get("pageshow")({persisted:true});
  }
  assert.equal(revalidations,2);assert.equal(reloads,1,'mounted Home refreshes in place; title keeps fallback');
  mode='tv';listeners.get(displayModeEvent)();assert.equal(active,1);assert.equal(attributes['data-novi-tv'],'true');
  mode='standard';listeners.get(displayModeEvent)();assert.equal(active,0);assert.equal(attributes['data-novi-tv'],'false');
  cleanup();assert.equal(active,0);assert.equal(listeners.size,0);
});
