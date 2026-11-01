import test from 'node:test';
import assert from 'node:assert/strict';
import {createTitlePreparationLock} from '../app/tv/title-preparation-lock.ts';
import {tvEpisodeTarget} from '../app/tv/title-model.ts';
test('title and episode acquisition share one owner, including cancellation and stale completion',()=>{
  const lock=createTitlePreparationLock();let titleCancels=0,episodeCancels=0;
  const title=lock.claim('title:42',()=>titleCancels++);
  assert.equal(typeof title,'number');assert.equal(lock.claim('episode:1:2',()=>episodeCancels++),null);
  lock.cancel();assert.equal(titleCancels,1);assert.equal(episodeCancels,0);
  assert.equal(lock.release(title),true);
  const episode=lock.claim('episode:1:2',()=>episodeCancels++);
  assert.equal(lock.release(title),false);assert.equal(lock.active,'episode:1:2');
  lock.cancel();assert.equal(episodeCancels,1);assert.equal(lock.release(episode),true);assert.equal(lock.active,null);
});
test('TV episode targets preserve specials, absolute numbering and source identity',()=>{
  const target=tvEpisodeTarget({tvdbId:77,name:'Special',seasonNumber:0,episodeNumber:2,absoluteNumber:101,runtimeMinutes:48,aired:'2026-01-01'});
  assert.deepEqual(target,{kind:'episode',seasonNumber:0,episodeNumber:2,absoluteNumber:101,episodeTvdbId:77,episodeName:'Special',runtimeMinutes:48,releaseDate:'2026-01-01'});
});
