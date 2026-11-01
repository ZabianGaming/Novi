import assert from 'node:assert/strict';
import test from 'node:test';
import { belowHeader, nextSpatialTarget, isTvBrowser, displayMode, remoteKey } from '../app/tv/navigation.ts';
const box=(left,top,width=100,height=150)=>({left,top,right:left+width,bottom:top+height,width,height});
test('TV detection is explicit and standard mode overrides a TV user agent',()=>{
  assert.equal(isTvBrowser('Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/68.0'),true);
  assert.equal(isTvBrowser('Mozilla/5.0 Chrome/140.0 Windows NT 10.0'),false);
  assert.equal(isTvBrowser('Mozilla/5.0 iPad'),false);
  assert.equal(isTvBrowser('webOS', 'standard'),false);
  assert.equal(isTvBrowser('desktop','tv'),true);
  assert.equal(displayMode('corrupt'),'auto');
});
test('spatial navigation traverses cards within a row and preserves the column across rows',()=>{
  const candidates=[{target:'left',box:box(0,100)},{target:'right',box:box(240,100)},{target:'down',box:box(120,300)},{target:'up',box:box(120,0,100,50)},{target:'diagonal',box:box(240,255)}];
  for(const [key,value] of [['ArrowLeft','left'],['ArrowRight','right'],['ArrowUp','up'],['ArrowDown','down']]) assert.equal(nextSpatialTarget(box(120,100),candidates,key),value);
});
test('navigation can reach offscreen rail items and does not wrap at an edge',()=>{
  assert.equal(nextSpatialTarget(box(1800,100),[{target:'next',box:box(1950,100)}],'ArrowRight'),'next');
  assert.equal(nextSpatialTarget(box(0,0),[{target:'right',box:box(120,0)}],'ArrowLeft'),null);
});
test('legacy remote key codes normalize without replacing normal keyboard keys',()=>{
  assert.equal(remoteKey('Unidentified',461),'TVBack');
  assert.equal(remoteKey('Unidentified',13),'Enter');
  assert.equal(remoteKey('',40),'ArrowDown');
  assert.equal(remoteKey('ArrowLeft',39),'ArrowLeft');
});

test('content covered by the fixed header cannot steal horizontal header navigation',()=>{
  const obscured=belowHeader(box(48,80,160,50),144);
  assert.equal(obscured.height,0);
  const partial=belowHeader(box(48,120,160,50),144);
  assert.equal(partial.top,144);assert.equal(partial.height,26);
  assert.equal(nextSpatialTarget(box(37,75,80,52),[{target:'nav',box:box(200,75,115,52)},{target:'content',box:partial}],'ArrowRight'),'nav');
});


test('legacy named remote arrows and OK normalize without depending on keyCode',()=>{
  for(const [key,expected] of [['Left','ArrowLeft'],['Right','ArrowRight'],['Up','ArrowUp'],['Down','ArrowDown'],['Return','Enter'],['Select','Enter'],['BrowserBack','TVBack']]) assert.equal(remoteKey(key,0),expected);
  assert.equal(remoteKey('a',37),'a');
});
