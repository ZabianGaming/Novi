import assert from "node:assert/strict";
import test from "node:test";
import { completedPlayback, trackablePlayback, resumablePlayback, PLAYBACK_STARTED_SECONDS, PLAYBACK_WATCHED_FRACTION } from "../modules/playback/progress-policy.ts";
import * as offline from "../public/offline-core.js";

test("viewing starts at one minute and watched status starts at Plex's 90 percent", () => {
  for (const position of [0, 5, 59.999]) assert.equal(trackablePlayback({positionSeconds:position,completed:false}),false);
  assert.equal(trackablePlayback({positionSeconds:60,completed:false}),true);
  assert.equal(trackablePlayback({positionSeconds:NaN}),false);
  assert.equal(trackablePlayback({positionSeconds:Infinity}),false);
  assert.equal(completedPlayback(800,1000),false);
  assert.equal(completedPlayback(899.99,1000),false);
  assert.equal(completedPlayback(900,1000),true);
  assert.equal(completedPlayback(240,300),false, "two minutes remaining must not mark a short title watched");
  assert.equal(completedPlayback(30,0),false, "unknown duration cannot infer completion");
  assert.equal(completedPlayback(30,40,true),true, "actually finishing a short video still counts");
  assert.equal(trackablePlayback({positionSeconds:0,completed:true}),true, "manual Mark watched remains valid without a duration");
  assert.equal(completedPlayback(95,100,false,false),false, "partial HLS duration is not a reliable completion signal");
});

test("offline and online rules stay aligned at tracking and completion boundaries", () => {
  assert.equal(offline.PLAYBACK_STARTED_SECONDS,PLAYBACK_STARTED_SECONDS);
  assert.equal(offline.PLAYBACK_WATCHED_FRACTION,PLAYBACK_WATCHED_FRACTION);
  for (const duration of [0,30,100,300,7200]) for (const position of [0,5,59.99,60,80,90,240,6480]) {
    const completed=completedPlayback(position,duration);
    assert.equal(offline.completedPlayback(position,duration),completed);
    assert.equal(offline.trackablePlayback({positionSeconds:position,completed}),trackablePlayback({positionSeconds:position,completed}));
  }
});

test("resume excludes previews and completed titles without a separate last-30-seconds rule", () => {
  const item={playbackHref:'/watch/1/1',positionSeconds:59.99,durationSeconds:300,completed:false};
  assert.equal(resumablePlayback(item),false);
  assert.equal(resumablePlayback({...item,positionSeconds:60}),true);
  assert.equal(resumablePlayback({...item,positionSeconds:60,completed:true}),false);
  assert.equal(resumablePlayback({...item,positionSeconds:60,playbackHref:null}),false);
  assert.equal(resumablePlayback({...item,positionSeconds:80,durationSeconds:100}),true);
});
