import assert from 'node:assert/strict';
import test from 'node:test';
import {readBrowsePosition,mergeBrowsePosition,installBrowseFocus} from '../app/tv/browse-focus.ts';
import {nextGridTarget} from '../app/tv/grid-navigation.ts';
import {watchlistPage} from '../app/tv/browse-model.ts';
const box=(x,y)=>({left:x,top:y,right:x+200,bottom:y+350,width:200,height:350});
test('TV grids retain column across rows and clamp an incomplete last row without wrapping',()=>{
  const items=Array.from({length:13},(_,target)=>({target,box:box(target%5*240,Math.floor(target/5)*400)}));
  assert.equal(nextGridTarget(4,items,'ArrowRight'),null);
  assert.equal(nextGridTarget(5,items,'ArrowLeft'),null);
  assert.equal(nextGridTarget(4,items,'ArrowDown'),9);
  assert.equal(nextGridTarget(9,items,'ArrowDown'),12);
  assert.equal(nextGridTarget(12,items,'ArrowUp'),7);
  assert.equal(nextGridTarget(2,items,'ArrowUp'),undefined);
  assert.equal(nextGridTarget(12,items,'ArrowDown'),undefined);
});
test('browse position is bounded, route-specific, and robust to unavailable or corrupt storage',()=>{
  const position={route:'/tv?view=movie',group:'rail:Trending',key:'movie:42',index:2,y:340,rails:[{id:'rail:Trending',left:500}]};
  let value=mergeBrowsePosition(null,position);
  assert.deepEqual(readBrowsePosition(value,position.route),position);
  assert.equal(readBrowsePosition(value,'/tv'),null);
  assert.equal(readBrowsePosition('broken',position.route),null);
  assert.equal(readBrowsePosition('{}',position.route),null);
  assert.equal(readBrowsePosition(JSON.stringify([{...position,index:-1}]),position.route),null);
  assert.equal(readBrowsePosition(JSON.stringify([{...position,y:Infinity}]),position.route),null);
  for(let index=0;index<20;index++) value=mergeBrowsePosition(value,{...position,route:`/tv?offset=${index}`});
  assert.equal(JSON.parse(value).length,8);
});
test('watchlist paging recovers when removing the last title on the last page',()=>{
  assert.equal(watchlistPage(31,30),30);
  assert.equal(watchlistPage(30,30),0);
  assert.equal(watchlistPage(0,300),0);
  assert.equal(watchlistPage(65,999),60);
});

test('browse restoration uses saved identity, falls back after removal and respects early user input',()=>{
  const savedElement=globalThis.HTMLElement,savedObserver=globalThis.MutationObserver;
  class Element extends EventTarget {
    constructor(key){super();this.key=key;}
    getAttribute(name){return name==='data-tv-key'?this.key:null;}
    closest(selector){return selector === '[data-tv-region],[data-tv-grid]' ? group : null;}
    matches(){return false;}
    focus(){doc.activeElement=this;}
    getBoundingClientRect(){return box(0,200);}
    scrollIntoView(){}
  }
  globalThis.HTMLElement=Element;
  let callback, entries, saved;
  const cards=[new Element('movie:1'),new Element('movie:2')];
  const group={getAttribute:name=>name==='data-tv-region'?'rail:Trending':null,querySelectorAll:()=>cards,scrollLeft:0};
  const root=new EventTarget(),doc=new EventTarget();
  Object.assign(root,{ownerDocument:doc,contains:element=>cards.includes(element),querySelectorAll:()=>[group],querySelector:()=>cards[0]});
  Object.assign(doc,{activeElement:null,querySelector:()=>null});
  const view=new EventTarget();
  Object.assign(view,{location:{pathname:'/tv',search:''},performance:{getEntriesByType:()=>[{type:'back_forward'}]},requestAnimationFrame:fn=>{callback=fn;return 1;},cancelAnimationFrame(){},scrollTo(x,y){this.scrollY=y;},scrollBy(){},innerHeight:1080,scrollY:0,sessionStorage:{getItem:()=>entries,setItem:(key,value)=>{saved=[key,value];}}});
  const position={route:'/tv',group:'rail:Trending',key:'movie:removed',index:5,y:500,rails:[{id:'rail:Trending',left:250}]};
  entries=JSON.stringify([position]);
  try {
    let handle=installBrowseFocus(root,'viewer-A',view);callback();
    assert.equal(doc.activeElement,cards[1]);assert.equal(group.scrollLeft,250);assert.equal(view.scrollY,500);
    handle.save();assert.equal(saved[0],'novi:tv-browse:v1:viewer-A');assert.equal(JSON.parse(saved[1])[0].key,'movie:2');handle.dispose();
    doc.activeElement=null;
    handle=installBrowseFocus(root,'viewer-A',view);doc.dispatchEvent(new Event('keydown'));callback();
    assert.equal(doc.activeElement,null);handle.dispose();
    view.sessionStorage.getItem=()=>{throw new Error('Unavailable');};
    handle=installBrowseFocus(root,'viewer-A',view);callback();assert.equal(doc.activeElement,cards[0]);assert.doesNotThrow(()=>handle.save());handle.dispose();
    doc.activeElement=null;view.sessionStorage.getItem=()=>null;let restored;
    handle=installBrowseFocus(root,'viewer-A',view,{entryFocus:false,onReady:value=>{restored=value;}});callback();
    assert.equal(doc.activeElement,null);assert.equal(restored,false);handle.dispose();
    let ready=false,notify;
    globalThis.MutationObserver=class {constructor(fn){notify=fn;}observe(){}disconnect(){}};
    entries=JSON.stringify([{...position,key:'movie:2',index:1}]);view.sessionStorage.getItem=()=>entries;
    handle=installBrowseFocus(root,'viewer-A',view,{entryFocus:false,ready:()=>ready});callback();assert.equal(doc.activeElement,null);
    ready=true;notify();callback();assert.equal(doc.activeElement,cards[1]);handle.dispose();
  } finally { if(savedElement===undefined)delete globalThis.HTMLElement;else globalThis.HTMLElement=savedElement;if(savedObserver===undefined)delete globalThis.MutationObserver;else globalThis.MutationObserver=savedObserver; }
});
