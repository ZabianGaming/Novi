import assert from "node:assert/strict";
import test from "node:test";
import { installTvRemote } from "../app/tv/remote.ts";

function fixture({legacyFocus=false,onBack}={}) {
  const saved=Object.fromEntries(["HTMLElement","Element","getComputedStyle","MutationObserver","KeyboardEvent"].map(key=>[key,globalThis[key]]));
  globalThis.KeyboardEvent = class extends Event { constructor(type, options) { super(type, options); this.key = options.key; } };
  let doc;
  class Element extends EventTarget {
    constructor(kind,left=0){super();this.kind=kind;this.left=left;this.attributes=new Map();this.clicks=0;this.scrolls=[];}
    matches(selector){return selector.startsWith(":disabled") ? false : selector.startsWith("textarea") ? this.kind==="input" : this.kind==="button";}
    closest(selector){return selector === '[data-tv-region]' ? this.region || null : null;}
    getBoundingClientRect(){return {left:this.left,top:100,right:this.left+100,bottom:150,width:100,height:50};}
    setAttribute(key,value){this.attributes.set(key,value);}
    getAttribute(key){return this.attributes.get(key)??null;}
    hasAttribute(key){return this.attributes.has(key);}
    removeAttribute(key){this.attributes.delete(key);}
    focus(options){if(legacyFocus&&options)throw new TypeError("Legacy focus");doc.activeElement=this;}
    scrollIntoView(options){if(legacyFocus&&typeof options==="object")throw new TypeError("Legacy scrolling");this.scrolls.push(options);}
    click(){this.clicks++;}
  }
  globalThis.Element=globalThis.HTMLElement=Element;
  globalThis.getComputedStyle=()=>({display:"block",visibility:"visible",opacity:"1"});
  globalThis.MutationObserver=class {observe(){}disconnect(){}};
  const first=new Element("button",0),second=new Element("button",140),input=new Element("input");
  const view=new EventTarget();Object.assign(view,{requestAnimationFrame:()=>1,cancelAnimationFrame(){},scrollBy(){},history:{length:1}});
  doc=new EventTarget();doc.defaultView=view;doc.body=new Element("body");doc.activeElement=doc.body;
  doc.body.querySelectorAll=()=>[first,second];
  doc.querySelector=()=>null;
  doc.querySelectorAll=selector=>selector.includes("data-tv-focused") ? [first,second].filter(element=>element.hasAttribute("data-tv-focused")) : [];
  const dispose=installTvRemote(doc,onBack);
  const key=(key,code=0,which=0,prevented=false)=>{
    const event=new Event("keydown",{cancelable:true});Object.assign(event,{key,keyCode:code,which});
    if(prevented)event.preventDefault();view.dispatchEvent(event);return event;
  };
  return {doc,first,second,input,key,dispose,cleanup(){dispose();for(const [key,value] of Object.entries(saved)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}}};
}

test("window-targeted legacy remote keys enter app focus, navigate and activate OK once",()=>{
  const f=fixture();try {
    assert.equal(f.key("Down").defaultPrevented,true);assert.equal(f.doc.activeElement,f.first);
    f.key("Right");assert.equal(f.doc.activeElement,f.second);
    f.key("Return");assert.equal(f.second.clicks,1);
    f.key("Left");assert.equal(f.doc.activeElement,f.first);
    assert.equal(f.key("Enter",13).defaultPrevented,true);
    assert.equal(f.first.clicks,1);
  }finally{f.cleanup();}
});

test("installed-app Back runs only after overlays and Escape handlers yield",()=>{
  let backs=0;const f=fixture({onBack:()=>backs++});try {
    f.key("Unidentified",461);assert.equal(backs,1);
    f.doc.querySelector=()=>({});f.key("Unidentified",461);assert.equal(backs,1);
    f.doc.querySelector=()=>null;
    f.doc.body.addEventListener("keydown",event=>event.preventDefault());
    f.key("Unidentified",461);assert.equal(backs,1);
  }finally{f.cleanup();}
});

test("keyCode-only and which-only remote input work with legacy focus/scroll methods",()=>{
  const f=fixture({legacyFocus:true});try {
    f.key("Unidentified",0,40);assert.equal(f.doc.activeElement,f.first);
    f.key("",39);assert.equal(f.doc.activeElement,f.second);
    assert.deepEqual(f.second.scrolls,[false]);
  }finally{f.cleanup();}
});

test("text editing, component-owned keys and disposed remote handlers keep their behavior",()=>{
  const f=fixture();try {
    f.doc.activeElement=f.input;assert.equal(f.key("Left").defaultPrevented,false);assert.equal(f.doc.activeElement,f.input);
    f.doc.activeElement=f.first;f.key("Right",39,0,true);assert.equal(f.doc.activeElement,f.first);
    f.dispose();assert.equal(f.key("Right").defaultPrevented,false);assert.equal(f.doc.activeElement,f.first);
  }finally{f.cleanup();}
});

test("remote integration stays within named rows and restores the last item on return",()=>{
  const f=fixture();try {
    const third=new f.first.constructor("button",0),fourth=new f.first.constructor("button",140);
    for(const [region,elements] of [["navigation",[f.first,f.second]],["titles",[third,fourth]]]) {
      for(const [index,element] of elements.entries()) { element.region={getAttribute:()=>region};element.setAttribute('data-tv-key',String(index)); }
    }
    f.doc.body.querySelectorAll=()=>[f.first,f.second,third,fourth];
    f.doc.activeElement=f.first;
    f.key("Right");assert.equal(f.doc.activeElement,f.second);
    f.key("Right");assert.equal(f.doc.activeElement,f.second);
    f.key("Down");assert.equal(f.doc.activeElement,third);
    f.key("Right");assert.equal(f.doc.activeElement,fourth);
    f.key("Up");assert.equal(f.doc.activeElement,f.second);
    f.key("Down");assert.equal(f.doc.activeElement,fourth);
  }finally{f.cleanup();}
});
