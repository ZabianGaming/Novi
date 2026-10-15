import assert from 'node:assert/strict';
import test from 'node:test';
import {announceProfileUpdate, PROFILE_UPDATED_EVENT, PROFILE_UPDATED_STORAGE_KEY} from '../modules/accounts/profile-events.ts';

test('profile updates refresh navigation and keep offline identity ownership intact', () => {
  const previousWindow=globalThis.window, previousStorage=globalThis.localStorage;
  const values=new Map(), events=[];
  globalThis.localStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  globalThis.window={dispatchEvent:event=>events.push(event.type)};
  try {
    values.set('novi:offline:profile:v2',JSON.stringify({id:'alice',name:'Old name'}));
    announceProfileUpdate('alice','New name');
    assert.deepEqual(JSON.parse(values.get('novi:offline:profile:v2')),{id:'alice',name:'New name'});
    assert.equal(JSON.parse(values.get(PROFILE_UPDATED_STORAGE_KEY)).userId,'alice');
    assert.equal(events.at(-1),PROFILE_UPDATED_EVENT);
    announceProfileUpdate('bob','Different account');
    assert.equal(JSON.parse(values.get('novi:offline:profile:v2')).name,'New name');
    globalThis.localStorage={getItem(){throw new Error('Blocked');}};
    announceProfileUpdate('alice','Still announce');
    assert.equal(events.length,3,'restricted storage must not prevent current-tab refresh');
  } finally {globalThis.window=previousWindow;globalThis.localStorage=previousStorage;}
});
