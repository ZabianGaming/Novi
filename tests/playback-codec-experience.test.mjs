import assert from "node:assert/strict";
import test from "node:test";
import { avoidJitteryCodec, experiencedPlaybackCodecs, heavyFrameDrops } from "../app/watch/codec-experience.ts";
import { installPlaybackDiagnostics } from "../app/watch/diagnostics.ts";

test("observed frame drops require a substantial continuous window, not cumulative seek discards", () => {
  const start={position:729,decodedFrames:137,droppedFrames:0};
  assert.equal(heavyFrameDrops(start,{position:741,decodedFrames:423,droppedFrames:63}),true);
  assert.equal(heavyFrameDrops(start,{position:734,decodedFrames:300,droppedFrames:60}),false);
  assert.equal(heavyFrameDrops(start,{position:741,decodedFrames:423,droppedFrames:0}),false);
  assert.equal(heavyFrameDrops({position:729,decodedFrames:137,droppedFrames:63},{position:741,decodedFrames:423,droppedFrames:63}),false);
  assert.equal(heavyFrameDrops(start,{position:741,decodedFrames:50,droppedFrames:63}),false);
  assert.equal(heavyFrameDrops(null,{position:741,decodedFrames:423,droppedFrames:63}),false);
});

test("codec experience is local, expires after seven days and preserves H264 and unknown codecs", () => {
  let value=null; const storage={getItem:()=>value,setItem:(_key,next)=>{value=next;}};
  const all=["h264","hevc","av1","vp9"], now=1_000;
  avoidJitteryCodec("hevc",storage,now);
  assert.deepEqual(experiencedPlaybackCodecs(all,storage,now),["h264","av1","vp9"]);
  assert.deepEqual(experiencedPlaybackCodecs(all,{getItem:()=>null},now),all);
  assert.deepEqual(experiencedPlaybackCodecs(all,storage,now+7*86400_000),all);
  avoidJitteryCodec("h264",storage,now); avoidJitteryCodec("unknown",storage,now);
  assert.deepEqual(Object.keys(JSON.parse(value)),["hevc"]);
  value="invalid"; assert.deepEqual(experiencedPlaybackCodecs(all,storage,now),all);
  const blocked={getItem(){throw Error("blocked");},setItem(){throw Error("blocked");}};
  assert.doesNotThrow(()=>avoidJitteryCodec("hevc",blocked));
  assert.deepEqual(experiencedPlaybackCodecs(all,blocked),all);
});

test("player measurements reset around seeks, waits and pauses and remove listeners on disposal", () => {
  const media=new EventTarget();
  Object.assign(media,{currentTime:100,duration:500,readyState:4,networkState:1,paused:false,ended:false,seeking:false,currentSrc:"https://example.test/video",buffered:{length:0},videoWidth:1920,videoHeight:1080});
  let total=100,dropped=0;
  media.getVideoPlaybackQuality=()=>({totalVideoFrames:total,droppedVideoFrames:dropped});
  const logger=installPlaybackDiagnostics(media,"test",async()=>new Response());
  const update=()=>media.dispatchEvent(new Event("timeupdate"));
  update(); media.currentTime=112; total=388; dropped=63;
  assert.equal(logger.hasHeavyFrameDrops(),true);
  for(const event of ["seeking","seeked","waiting","stalled","pause","emptied","loadstart"]) {
    media.dispatchEvent(new Event(event)); assert.equal(logger.hasHeavyFrameDrops(),false);
    update(); media.currentTime+=12; total+=288; dropped+=63;
    assert.equal(logger.hasHeavyFrameDrops(),true);
  }
  media.seeking=true; assert.equal(logger.hasHeavyFrameDrops(),false); update(); media.seeking=false;
  assert.equal(logger.hasHeavyFrameDrops(),false);
  logger.dispose(); update(); media.currentTime+=12;total+=288;dropped+=63;
  assert.equal(logger.hasHeavyFrameDrops(),false);
});

test("settled frame loss is learned automatically once without switching playback", context => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const media = Object.assign(new EventTarget(), { currentTime: 0, duration: 500, readyState: 4, networkState: 1, paused: false, ended: false, seeking: false, currentSrc: "", buffered: { length: 0 } });
  let total = 8, dropped = 0, learned = 0;
  media.getVideoPlaybackQuality = () => ({ totalVideoFrames: total, droppedVideoFrames: dropped });
  const logger = installPlaybackDiagnostics(media, "test", async () => new Response(), () => learned++);
  media.dispatchEvent(new Event("timeupdate"));
  media.currentTime = 8.88; total = 217; dropped = 45;
  context.mock.timers.tick(10_000);
  assert.equal(learned, 1);
  media.currentTime = 19; total = 450; dropped = 90;
  context.mock.timers.tick(10_000);
  assert.equal(learned, 1);
  assert.equal(media.paused, false);
  logger.dispose(); context.mock.timers.tick(10_000);
  assert.equal(learned, 1);
});

test("automatic learning excludes seeks, buffering, pauses, hidden playback and insufficient evidence", context => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const previousDocument = globalThis.document;
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  globalThis.document = document;
  try {
    for (const state of ["seeking", "waiting", "pause", "hidden", "short", "smooth", "disposed"]) {
      const media = Object.assign(new EventTarget(), { currentTime: 0, duration: 500, readyState: 4, networkState: 1, paused: false, ended: false, seeking: false, currentSrc: "", buffered: { length: 0 } });
      let total = 8, dropped = 0, learned = 0;
      media.getVideoPlaybackQuality = () => ({ totalVideoFrames: total, droppedVideoFrames: dropped });
      const logger = installPlaybackDiagnostics(media, "test", async () => new Response(), () => learned++);
      media.dispatchEvent(new Event("timeupdate"));
      media.currentTime = state === "short" ? 3 : 9; total = 220; dropped = state === "smooth" ? 1 : 45;
      if (state === "seeking") { media.seeking = true; media.dispatchEvent(new Event("seeking")); }
      if (state === "waiting") { media.readyState = 2; media.dispatchEvent(new Event("waiting")); }
      if (state === "pause") { media.paused = true; media.dispatchEvent(new Event("pause")); }
      if (state === "hidden") { document.visibilityState = "hidden"; document.dispatchEvent(new Event("visibilitychange")); }
      if (state === "disposed") logger.dispose();
      context.mock.timers.tick(10_000);
      assert.equal(learned, 0, state);
      logger.dispose(); document.visibilityState = "visible";
    }
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
