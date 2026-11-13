import assert from 'node:assert/strict';
import test from 'node:test';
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
test('watchlist paging recovers when removing the last title on the last page',()=>{
  assert.equal(watchlistPage(31,30),30);
  assert.equal(watchlistPage(30,30),0);
  assert.equal(watchlistPage(0,300),0);
  assert.equal(watchlistPage(65,999),60);
});
