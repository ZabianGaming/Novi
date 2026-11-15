import assert from "node:assert/strict";
import test from "node:test";
import { thumbnailFor } from "../modules/my-content/thumbnails.ts";

const youtube = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const drive = (id) => `https://drive.google.com/thumbnail?id=${id}&sz=w640`;

test("YouTube links give the video's thumbnail", () => {
  assert.equal(thumbnailFor("https://youtu.be/HF5vGPU4vUo?si=x"), youtube("HF5vGPU4vUo"));
  assert.equal(thumbnailFor("https://www.youtube.com/watch?v=LrAtBtQnvCE&t=30s&list=PL1"), youtube("LrAtBtQnvCE"));
  assert.equal(thumbnailFor("https://m.youtube.com/shorts/aGaJ4CryS7g"), youtube("aGaJ4CryS7g"));
  assert.equal(thumbnailFor("https://youtube.com/live/7Kw38BHw33U"), youtube("7Kw38BHw33U"));
  assert.equal(thumbnailFor("https://music.youtube.com/watch?v=Jg9ciJZK7cw"), youtube("Jg9ciJZK7cw"));
  assert.equal(thumbnailFor("https://www.youtube.com/embed/KZ6cxq0opJE"), youtube("KZ6cxq0opJE"));
});

test("Google Drive links give the file's thumbnail", () => {
  assert.equal(thumbnailFor("https://drive.google.com/file/d/1z3exqZG6touJ0dslhPvUVgc6HA3ZUePt/view?usp=sharing"), drive("1z3exqZG6touJ0dslhPvUVgc6HA3ZUePt"));
  assert.equal(thumbnailFor("https://drive.google.com/open?id=1SFgAbCdEfGh"), drive("1SFgAbCdEfGh"));
  assert.equal(thumbnailFor("https://drive.google.com/uc?id=1SFgAbCdEfGh&export=download"), drive("1SFgAbCdEfGh"));
});

test("anything else has no thumbnail", () => {
  for (const value of [
    "https://youtube.com.evil.test/watch?v=HF5vGPU4vUo",
    "https://evilyoutube.com/watch?v=HF5vGPU4vUo",
    "http://youtu.be/HF5vGPU4vUo",
    "https://youtu.be/short",
    "https://www.youtube.com/watch?v=HF5vGPU4vUo%22",
    "https://drive.google.com/file/d/short/view",
    "https://drive.google.com.evil.test/file/d/1z3exqZG6touJ0dslhPvUVgc6HA3ZUePt/view",
    "https://example.com/video.mp4",
    "", null, undefined, "not a url",
  ]) assert.equal(thumbnailFor(value), null, String(value));
});
