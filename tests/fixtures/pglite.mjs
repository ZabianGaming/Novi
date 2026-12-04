// Fresh PGlite databases without paying for initdb each time.
//
// `new PGlite()` runs initdb on every call, which takes about 0.75s. Loading an
// already initialised, empty data directory takes about 0.15s and produces the
// same empty cluster. The template is built once per PGlite version and kept in
// the OS temp directory, so parallel test processes share it.
import { PGlite } from "@electric-sql/pglite";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The package does not export its package.json, so read the installed copy directly.
const { version } = JSON.parse(await readFile(new URL("../../node_modules/@electric-sql/pglite/package.json", import.meta.url), "utf8"));
const templatePath = join(tmpdir(), `novi-pglite-template-${version}.tar`);

async function loadTemplate() {
  try {
    return new Blob([await readFile(templatePath)]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const seed = await PGlite.create();
  const dump = await seed.dumpDataDir("none");
  await seed.close();
  // Write to a private file and rename, so a parallel process never reads a partial template.
  const partial = `${templatePath}.${process.pid}.partial`;
  await writeFile(partial, Buffer.from(await dump.arrayBuffer()));
  // Another process may have won the race; its template is identical.
  await rename(partial, templatePath).catch(() => rm(partial, { force: true }));
  return dump;
}

const template = await loadTemplate();

/** A new, empty PGlite database. Accepts the same options as `new PGlite(options)`. */
export function freshPGlite(options = {}) {
  return new PGlite({ ...options, loadDataDir: template });
}
