import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as profiles from '../modules/profiles/streaming-profile.ts';

function fixture(file,name,props,fetcher){
 const slots=[],effects=[];let cursor=0;
 const react={useRef(value){const i=cursor++;return slots[i]??=( {current:value});},useState(value){const i=cursor++;if(!(i in slots))slots[i]=typeof value==='function'?value():value;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},useEffect(fn,deps){const i=cursor++;if(!slots[i]||deps.some((value,index)=>value!==slots[i][index])){slots[i]=deps;effects.push(fn);}}};
 const jsx=(type,props)=>({type,props});
 const dependencies={'react':react,'react/jsx-runtime':{jsx,jsxs:jsx},'@/modules/profiles/streaming-profile':profiles,'./user-settings.module.css':{default:{}}};
 const context={exports:{},AbortController,fetch:fetcher,require(name){assert.ok(name in dependencies,name);return dependencies[name];}};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../app/account/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return{render(){cursor=0;const tree=context.exports[name](props);while(effects.length)effects.shift()();return tree;}};
}
function nodes(tree){const result=[];function visit(node){if(Array.isArray(node))return node.forEach(visit);if(!node||typeof node!=='object')return;result.push(node);visit(node.props?.children);}visit(tree);return result;}
const field=(tree,id)=>nodes(tree).find(node=>node.props?.id===id);
const retry=tree=>nodes(tree).find(node=>node.type==='button');
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('streaming selections automatically persist the complete profile using the preset size',async()=>{
 const writes=[];const ui=fixture('streaming-settings.tsx','StreamingSettings',{initial:{...profiles.DEFAULT_STREAMING_PROFILE,gbPerHour:9}},async(url,init)=>{writes.push({url,body:JSON.parse(init.body)});return Response.json({profile:writes.at(-1).body});});
 let tree=ui.render();assert.equal(writes.length,0);assert.equal(field(tree,'streaming-size'),undefined);assert.ok(field(tree,'streaming-hdr'));assert.equal(retry(tree),undefined);
 field(tree,'streaming-quality').props.onChange({target:{value:'cinema'}});await settle();tree=ui.render();assert.equal(writes.length,1);assert.equal(writes[0].body.gbPerHour,4);assert.equal(field(tree,'streaming-quality').props.value,'cinema');
 field(tree,'streaming-hdr').props.onChange({target:{value:'hdr'}});await settle();tree=ui.render();assert.equal(writes[1].body.hdrPreference,'hdr');assert.equal(writes[1].body.preset,'cinema');
 field(tree,'streaming-language').props.onChange({target:{value:'any'}});await settle();assert.equal(writes[2].body.releaseLanguage,'any');assert.equal(writes[2].body.hdrPreference,'hdr');
});

test('streaming saves are single-flight and failed changes remain retryable',async()=>{
 let finish,fail=true,calls=0;const ui=fixture('streaming-settings.tsx','StreamingSettings',{initial:profiles.DEFAULT_STREAMING_PROFILE},()=>{calls++;return new Promise(resolve=>{finish=()=>resolve(fail?Response.json({detail:'Temporary outage'},{status:503}):Response.json({profile:{...profiles.DEFAULT_STREAMING_PROFILE,releaseLanguage:'any'}}));});});
 let tree=ui.render();const change=field(tree,'streaming-language').props.onChange;change({target:{value:'any'}});change({target:{value:'english'}});assert.equal(calls,1);assert.equal(field(ui.render(),'streaming-quality').props.disabled,true);
 finish();await settle();tree=ui.render();assert.equal(field(tree,'streaming-language').props.value,'any');assert.ok(nodes(tree).find(node=>node.props?.role==='alert'));assert.ok(retry(tree));
 fail=false;retry(tree).props.onClick();finish();await settle();tree=ui.render();assert.equal(calls,2);assert.equal(retry(tree),undefined);assert.equal(field(tree,'streaming-language').props.value,'any');
});

function resumeFixture({wrongUser=false,failWrite=false}={}){
 const writes=[];const ui=fixture('resume-settings.tsx','ResumeSettings',{userId:'viewer'},async(url,init={})=>{
  if(init.method!=='PUT')return Response.json({userId:wrongUser?'other':'viewer',mode:'never',days:null,expiryEnabled:false});
  const body=JSON.parse(init.body);writes.push(body);return failWrite?Response.json({detail:'Temporary outage'},{status:503}):Response.json({userId:'viewer',mode:body.mode,days:body.days,expiryEnabled:false});
 });return{ui,writes,setFailure(value){failWrite=value;}};
}

test('resume preferences never write on load and select changes save with account scope',async()=>{
 const {ui,writes}=resumeFixture();assert.equal(field(ui.render(),'resume-period').props.disabled,true);await settle();let tree=ui.render();assert.equal(writes.length,0);assert.equal(retry(tree),undefined);
 field(tree,'resume-period').props.onChange({target:{value:'42'}});await settle();tree=ui.render();assert.deepEqual(writes,[{expectedUserId:'viewer',mode:'days',days:42}]);assert.equal(field(tree,'resume-period').props.value,'42');
 field(tree,'resume-period').props.onChange({target:{value:'never'}});await settle();assert.deepEqual(writes[1],{expectedUserId:'viewer',mode:'never',days:null});
});

test('custom resume durations validate before persistence and save on blur or Enter once',async()=>{
 const {ui,writes}=resumeFixture();ui.render();await settle();let tree=ui.render();field(tree,'resume-period').props.onChange({target:{value:'custom'}});tree=ui.render();assert.equal(writes.length,0);
 field(tree,'resume-custom-days').props.onChange({target:{value:'0'}});tree=ui.render();field(tree,'resume-custom-days').props.onBlur();await settle();tree=ui.render();assert.equal(writes.length,0);assert.ok(nodes(tree).find(node=>node.props?.role==='alert'));
 field(tree,'resume-custom-days').props.onChange({target:{value:'55'}});tree=ui.render();const input=field(tree,'resume-custom-days');input.props.onKeyDown({key:'Enter',preventDefault(){}});input.props.onBlur();await settle();assert.equal(writes.length,1);assert.equal(writes[0].days,55);
});

test('resume write failures preserve selection for retry and wrong-account loads stay disabled',async()=>{
 const fixture=resumeFixture({failWrite:true});fixture.ui.render();await settle();let tree=fixture.ui.render();field(tree,'resume-period').props.onChange({target:{value:'90'}});await settle();tree=fixture.ui.render();assert.equal(field(tree,'resume-period').props.value,'90');assert.ok(retry(tree));fixture.setFailure(false);retry(tree).props.onClick();await settle();assert.equal(retry(fixture.ui.render()),undefined);assert.equal(fixture.writes.length,2);
 const other=resumeFixture({wrongUser:true});other.ui.render();await settle();tree=other.ui.render();assert.equal(field(tree,'resume-period').props.disabled,true);assert.equal(other.writes.length,0);assert.ok(nodes(tree).find(node=>node.props?.role==='alert'));
});
