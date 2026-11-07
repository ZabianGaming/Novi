import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { searchHref } from "../app/tv/secondary-model.ts";
import { installedWebosBack } from "../app/tv/webos.ts";
import { installSearchKeys } from "../app/tv/search-navigation.ts";
const wrapper=({children})=>children;
async function load(path,deps={}){
  const exports={};const code=ts.transpileModule(await readFile(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code,{exports,require:name=>{if(name==='react')return React;if(name==='react/jsx-runtime')return jsx;if(name.endsWith('.module.css'))return {default:new Proxy({},{get:(_,key)=>key})};assert.ok(name in deps,name);return deps[name];},URLSearchParams,console,process:{env:{}}});return exports;
}
const controls=await load('app/tv/controls.tsx',{'./icons':{TvIcon:()=>null}});
const render=(component,props)=>renderToStaticMarkup(jsx.jsx(component,props));
test('TV search keeps query and paging in bounded links and separates errors from empty results',async()=>{
  const {TvSearchScreen}=await load('app/tv/search-screen.tsx',{'./controls':controls,'./interface-shell':{TvCard:({item,entry})=>jsx.jsx('a',{'data-tv-entry':entry?'':undefined,href:`/tv/title/movie/${item.tvdbId}`,children:item.name})},'./secondary-navigation':{TvSecondaryNavigation:wrapper},'./secondary-model':{searchHref},'./search-navigation':{installSearchKeys}});
  const props={owner:'viewer',query:'A & B',offset:36,items:[{name:'Fixture',tvdbId:42}],next:72,error:''};
  let html=render(TvSearchScreen,props);assert.match(html,/data-tv-grid="search"/);assert.match(html,/Previous results/);assert.match(html,/Next results/);assert.match(html,/offset=72/);assert.match(html,/q=A\+%26\+B/);assert.match(html,/value="A &amp; B"/);
  html=render(TvSearchScreen,{...props,items:[],next:null});assert.match(html,/No matching titles/);assert.doesNotMatch(html,/data-tv-grid/);
  html=render(TvSearchScreen,{...props,items:[],next:null,error:'Search unavailable'});assert.match(html,/role="alert"/);assert.match(html,/Try search again/);assert.doesNotMatch(html,/No matching titles/);
  assert.equal(searchHref(' title ',9999),'/tv?view=search&q=title&offset=420');
});
test('TV sign-in uses the shared auth handler, large fields and owner-facing setup recovery',async()=>{
  const {LoginClient}=await load('app/login/login-client.tsx',{'@supabase/ssr':{createBrowserClient:()=>{throw new Error('No auth during rendering');}},'@/modules/accounts/complete-sign-in':{completeNoviSignIn(){},NoviSignInError:class extends Error{}},'./tv-pairing-panel':{TvPairingPanel:()=>jsx.jsx('section',{'data-test-qr-panel':''})},'../tv/controls':controls,'../tv/connect/code':await import('../app/tv/connect/code.ts'),'../tv/secondary-model':await import('../app/tv/secondary-model.ts')});
  const props={tv:true,pairingEnabled:true,configured:true,url:'https://fixture.invalid',publishableKey:'fixture',returnTo:'/tv',error:null};
  let html=render(LoginClient,props);assert.match(html,/type="password"/);assert.match(html,/data-tv-arrow-exit/);assert.match(html,/Refresh sign-in/);assert.match(html,/Full website/);assert.match(html,/data-test-qr-panel/);
  html=render(LoginClient,{...props,pairingEnabled:false});assert.doesNotMatch(html,/data-test-qr-panel/);
  html=render(LoginClient,{...props,configured:false});assert.match(html,/server owner/);assert.doesNotMatch(html,/type="password"|SUPABASE_SECRET_KEY/);
  html=render(LoginClient,{...props,tv:false,configured:false});assert.match(html,/SUPABASE_SECRET_KEY/);
});
test('only TV return destinations choose the TV sign-in presentation',async()=>{
  const page=await load('app/login/page.tsx',{'@/modules/accounts/supabase-config':{getSupabaseAuthConfiguration:()=>({configured:true,url:'https://fixture.invalid',publishableKey:'fixture'})},'./login-client':{LoginClient:({tv,returnTo})=>jsx.jsx('div',{'data-tv-login':String(Boolean(tv)),'data-return':returnTo})},'next/link':{default:({children,...props})=>jsx.jsx('a',{...props,children})},'../novi-mark':{NoviWordmark:()=>null}});
  for(const returnTo of ['/tv','/tv?view=search&q=fixture','/tv/title/movie/42','/account','/tv/connect','/tv/connect#code=ABCD-EFGH','/tv-tools','//foreign.example/tv']){
    const html=renderToStaticMarkup(await page.default({searchParams:Promise.resolve({returnTo})}));
    assert.match(html,new RegExp(`data-tv-login="${/^\/tv(?:[/?]|$)/.test(returnTo)&&!/^\/tv\/connect(?:[/?#]|$)/.test(returnTo)}"`));
  }
});
test('TV settings groups support and deliberate full-website handoffs without auth work on render',async()=>{
  const {TvSettingsScreen}=await load('app/tv/interface-settings.tsx',{'@supabase/ssr':{createBrowserClient(){throw new Error('No auth during rendering');}},'./controls':controls,'./secondary-navigation':{TvSecondaryNavigation:wrapper},'./secondary-model':await import('../app/tv/secondary-model.ts')});
  const html=render(TvSettingsScreen,{owner:'viewer',displayName:'Fixture viewer'});
  assert.match(html,/Refresh app/);assert.match(html,/Remote and playback/);assert.match(html,/Help and connection/);assert.match(html,/<details>/);assert.match(html,/Account settings · Full website/);
});
test('installed root Back requests the TV exit prompt without invoking native confirm or closing',()=>{
  let prompted=0;const view={location:{pathname:'/tv',search:''},confirm(){throw new Error('Native prompt');},close(){throw new Error('Must wait for user');}};
  installedWebosBack(view,()=>prompted++);assert.equal(prompted,1);
});
test('result-to-form movement reaches an offscreen form and remembers the result on return',()=>{
  const listeners=new Map(),doc={activeElement:null};let scrolled;
  function element(kind,top){const target={kind,getBoundingClientRect:()=>({top}),closest:selector=>selector==='form'?(kind==='submit'?target:null):kind==='card'?target:null,focus:()=>{doc.activeElement=target;},scrollIntoView:()=>{scrolled=target;}};return target;}
  const submit=element('submit',-200),first=element('card',180),second=element('card',180),later=element('card',600),items=[first,second,later];
  const root={ownerDocument:doc,contains:element=>[submit,...items].includes(element),querySelector:()=>submit,querySelectorAll:()=>items,addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
  const dispose=installSearchKeys(root);let prevented=false;
  doc.activeElement=second;listeners.get('focusin')({target:second});listeners.get('keydown')({key:'ArrowUp',preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.equal(doc.activeElement,submit);assert.equal(scrolled,submit);
  listeners.get('keydown')({key:'ArrowDown',preventDefault(){}});assert.equal(doc.activeElement,second);
  doc.activeElement=later;prevented=false;listeners.get('keydown')({key:'ArrowUp',preventDefault(){prevented=true;}});assert.equal(prevented,false);
  dispose();assert.equal(listeners.size,0);
});
