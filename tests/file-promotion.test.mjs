import assert from "node:assert/strict";
import test from "node:test";
import { promoteFile } from "../services/file-promotion.mjs";

test("file promotion uses rename when source and destination share a volume", async () => {
  const calls = [];
  const result = await promoteFile("staging", "library", {
    async rename(...args) { calls.push(["rename", ...args]); },
    async copyFile(...args) { calls.push(["copy", ...args]); },
    async rm(...args) { calls.push(["rm", ...args]); },
  });
  assert.equal(result, "renamed");
  assert.deepEqual(calls, [["rename", "staging", "library"]]);
});

test("cross-volume promotion copies beside the target before publishing", async () => {
  const calls = [];
  let renameCount = 0;
  const result = await promoteFile("C:/staging/book.partial", "D:/books/book.m4b", {
    async rename(...args) {
      calls.push(["rename", ...args]);
      if (renameCount++ === 0) throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
    },
    async copyFile(...args) { calls.push(["copy", ...args]); },
    async rm(...args) { calls.push(["rm", ...args]); },
  });
  assert.equal(result, "copied");
  assert.deepEqual(calls, [
    ["rename", "C:/staging/book.partial", "D:/books/book.m4b"],
    ["copy", "C:/staging/book.partial", "D:/books/book.m4b.novi-partial"],
    ["rename", "D:/books/book.m4b.novi-partial", "D:/books/book.m4b"],
    ["rm", "C:/staging/book.partial", { force: true }],
  ]);
});
