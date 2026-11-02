import assert from "node:assert/strict";
import test from "node:test";
import { playerKey, remoteSeek, playerTime } from "../app/tv/player-interaction.ts";

test("TV playback recognizes native webOS keys and desktop equivalents", () => {
  for (const [key,code,expected] of [["Escape",0,"back"],["",461,"back"],["BrowserBack",0,"back"],["MediaPlayPause",0,"toggle"],["",179,"toggle"],[" ",0,"toggle"],["",415,"play"],["",19,"pause"],["",413,"stop"],["",412,"rewind"],["",417,"forward"],["Enter",13,"ok"],["ArrowLeft",37,"ArrowLeft"]]) assert.equal(playerKey(key,code),expected);
});

test("legacy TV events work when Chromium supplies only a numeric key code", () => {
  assert.equal(playerKey("Unidentified",39),"ArrowRight");
  assert.equal(playerKey("Unidentified",38),"ArrowUp");
  assert.equal(playerKey("Unidentified",32),"toggle");
  assert.equal(playerKey("Unidentified",27),"back");
});
test("remote seeking accelerates held keys and stays inside the full source timeline", () => {
  assert.equal(remoteSeek(200,3600,1),210);
  assert.equal(remoteSeek(200,3600,-1,1000),170);
  assert.equal(remoteSeek(200,3600,1,3000),260);
  assert.equal(remoteSeek(3599,3600,1,8000),3600);
  assert.equal(remoteSeek(1,3600,-1),0);
  for (const duration of [0,NaN,Infinity,-1]) assert.equal(remoteSeek(25,duration,1),25);
});
test("TV elapsed and remaining labels handle unknown runtimes and long films", () => {
  assert.equal(playerTime(NaN),"0:00"); assert.equal(playerTime(-2),"0:00");
  assert.equal(playerTime(65.9),"1:05"); assert.equal(playerTime(7325),"2:02:05");
});
