import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { evaluateReleaseIdentity } from "../modules/acquisition/release-identity.ts";
import { auditLinks, describeResult, identifiedCoverage, linkProblem, PROBLEMS, retryTitle, titleWithAliases } from "./torrent-curation-cleanup.mjs";
import { targetKey } from "./torrent-curation-coverage.mjs";
import { publishRows } from "./torrent-curation-publish.mjs";

/**
 * One start-to-finish run: scan, check every proposed link, publish, then check
 * and retry what is saved. Details go to files beside the scan database, so the
 * output stays short however large the run is.
 */
/** Playback cannot use these, or should not, so they are never published. */
const HOLD_BACK = new Set(["theater", "3d", "rifftrax", "file", "uncached", "over"]);
const OTHER_CUT = /(?:^|[ ._\-[\]()])(?:extended|unrated|uncut|director'?s?[ ._-]?cut|[a-z]+[ ._-]cut|fan[ ._-]?edit|open[ ._-]?matte|colou?ri[sz]ed|black[ ._-]and[ ._-]chrome)(?=[ ._\-[\]()]|$)/i;
const LIST_LIMIT = 40;

/** Why a person should glance at a link that passed the checks, or null. */
export function worthALook(pick, title, problem) {
  if (problem) return PROBLEMS[problem];
  if (title.mediaType !== "movie") return null;
  // "The Final Cut" as a title is not another cut.
  if (OTHER_CUT.test(pick.title) && !OTHER_CUT.test(title.name)) return "May be a different cut";
  const request = { title: title.name, titleAliases: title.titleAliases, year: title.year, mediaType: "movie" };
  return pick.collectionMembers || evaluateReleaseIdentity(pick.title, request).accepted ? null : "Release name differs from the title";
}

/**
 * Checks the links a scan proposes and holds back the ones playback could not
 * use. Safe to repeat: held links are already gone from the results.
 */
export async function checkScan(path, { tvdb, cachedFiles, onProgress = () => {} }) {
  const db = new DatabaseSync(path);
  const links = [], held = [], notFound = [], failed = [];
  let missingEpisodes = 0;
  try {
    db.exec("PRAGMA busy_timeout=5000");
    const run = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='run'").get().value);
    const rows = db.prepare("SELECT * FROM targets WHERE status IN ('done','partial','failed') ORDER BY position").all();
    const save = db.prepare("UPDATE targets SET status=?, result=? WHERE position=?");
    for (const [index, row] of rows.entries()) {
      onProgress(`Checking proposed links ${index + 1}/${rows.length}`);
      const base = { mediaType: row.media_type, tvdbId: row.tvdb_id, name: row.title_name ?? targetKey(row.media_type, row.tvdb_id) };
      if (row.status === "failed" || !row.result) { failed.push(base); continue; }
      const result = JSON.parse(row.result);
      if (row.media_type === "series") missingEpisodes += result.missing ?? 0;
      const kept = [];
      let changed = false;
      if (result.selections.length) {
        const files = await cachedFiles([...new Set(result.selections.map(pick => pick.hash))], true);
        const title = await titleWithAliases(tvdb, row.media_type, row.tvdb_id);
        const check = async (pick, id) => {
          const own = id === row.tvdb_id ? title : await titleWithAliases(tvdb, "movie", id);
          const proposed = publishRows({ media_type: row.media_type, tvdb_id: id }, { selections: [{ ...pick, collectionMembers: undefined }] }, run);
          return proposed.length ? linkProblem(proposed[0], pick.title, files.get(pick.hash), own) : null;
        };
        for (const pick of result.selections) {
          let problem = await check(pick, row.tvdb_id);
          // A pack with a few unrecognised files still serves its other episodes.
          if (problem === "file" && pick.coverage.length > 1) {
            const coverage = identifiedCoverage(pick.coverage, files.get(pick.hash), title);
            if (coverage.length) {
              missingEpisodes += pick.coverage.length - coverage.length;
              pick.episodes = pick.episodes?.filter((_, index) => coverage.includes(pick.coverage[index]));
              pick.coverage = coverage;
              changed = true;
              problem = await check(pick, row.tvdb_id);
            }
          }
          if (HOLD_BACK.has(problem)) {
            held.push({ ...base, problem, release: pick.title });
            changed = true;
            continue;
          }
          if (pick.collectionMembers) {
            const members = [];
            for (const id of pick.collectionMembers) if (id === row.tvdb_id || !HOLD_BACK.has(await check(pick, id))) members.push(id);
            if (members.length !== pick.collectionMembers.length) { pick.collectionMembers = members; changed = true; }
          }
          kept.push(pick);
          links.push({ ...base, name: title.name, year: title.year, scope: pick.scope, episodes: pick.coverage.length, release: pick.title, look: worthALook(pick, title, problem) });
        }
      }
      if (!kept.length && !result.kept && (row.media_type === "movie" || !(result.ended !== undefined && !result.missing))) notFound.push(base);
      if (changed) {
        result.selections = kept;
        // Nothing was linked, so the title must not look recently checked.
        if (!kept.length) { delete result.checks; result.missing ||= 1; }
        save.run(kept.length && row.status === "done" ? "done" : "partial", JSON.stringify(result), row.position);
      }
    }
  } finally { db.close(); }
  return { links, held, notFound, failed, missingEpisodes, titles: links.length ? new Set(links.map(link => targetKey(link.mediaType, link.tvdbId))).size : 0 };
}

const named = item => `${item.name}${item.year ? ` (${item.year})` : ""}`;
const scopeLabel = link => link.mediaType === "series" ? ` [${link.scope.startsWith("episode:") ? "episode" : link.scope}, ${link.episodes} ep]` : "";

/** Counts a show's episodes once per reason, so one long show cannot fill the list. */
function grouped(items, reason) {
  const groups = new Map();
  for (const item of items) {
    const key = item.mediaType === "series" ? `${item.tvdbId}:${reason(item)}` : Symbol(item.name);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { ...item, count: 1 });
  }
  return [...groups.values()];
}
const more = item => item.count > 1 ? ` and ${item.count - 1} more` : "";

/** A short list, with the rest left to the review file. */
function list(heading, items, line) {
  if (!items.length) return [];
  return [`${heading} (${items.length}):`, ...items.slice(0, LIST_LIMIT).map(item => `  ${line(item)}`), ...(items.length > LIST_LIMIT ? [`  … ${items.length - LIST_LIMIT} more in the review file`] : [])];
}

export function scanSummary({ links, held, notFound, failed, missingEpisodes, titles }) {
  const movies = links.filter(link => link.mediaType === "movie").length;
  return [
    `Proposed ${links.length} links for ${titles} titles: ${movies} movies, ${links.length - movies} TV links covering ${links.reduce((sum, link) => sum + link.episodes, 0)} episodes. ${missingEpisodes} aired episodes had no link.`,
    ...list("Held back", grouped(held, item => item.problem), item => `${named(item)} · ${PROBLEMS[item.problem]} · ${item.release}${more(item)}`),
    ...list("Worth a look", grouped(links.filter(link => link.look), link => link.look), link => `${named(link)}${scopeLabel(link)} ${link.mediaType}:${link.tvdbId} · ${link.look} · ${link.release}${more(link)}`),
    ...list("No link found", notFound, item => `${named(item)} ${item.mediaType}:${item.tvdbId}`),
    ...list("Failed", failed, item => `${named(item)} ${item.mediaType}:${item.tvdbId}`),
  ];
}

/** Runs this same script for one stage and sends its output to the log file. */
function stage(args, log) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...args], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => log.write(chunk));
    let tail = "";
    child.stderr.on("data", chunk => { tail = (tail + chunk).slice(-400); });
    child.once("error", reject);
    child.once("close", code => code ? reject(new Error(`The ${args[0]} stage stopped (${tail.trim().split("\n").at(-1) || `exit ${code}`}).`)) : resolve());
  });
}

export async function bulkRun({ connection, deps, target, path, scanArgs, hold, say = console.log, runStage = stage }) {
  await mkdir(dirname(path), { recursive: true });
  const files = join(dirname(path), basename(path, ".sqlite"));
  const log = createWriteStream(`${files}.log`, { flags: "a" });
  const note = message => log.write(`[${new Date().toLocaleTimeString("en-GB")}] ${message}\n`);
  try {
    say(`Scan database: ${path}\nLog: ${files}.log`);
    await runStage(["scan", "--db", path, "--target", target, ...scanArgs], log);
    const checked = await checkScan(path, { ...deps, onProgress: note });
    await writeFile(`${files}.review.txt`, [...checked.held.map(item => `HELD BACK ${named(item)} ${item.mediaType}:${item.tvdbId} · ${item.release} · ${PROBLEMS[item.problem]}`), ...checked.links.map(link => `${named(link)}${scopeLabel(link)} ${link.mediaType}:${link.tvdbId} · ${link.release}${link.look ? ` · ${link.look}` : ""}`)].join("\n") + "\n");
    for (const line of scanSummary(checked)) say(line);
    say(`Every proposed link: ${files}.review.txt`);
    if (hold) { say(`Nothing published. Run the same command without --hold, with --db "${path}", to continue.`); return { checked }; }

    await runStage(["publish", "--db", path, "--target", target], log);
    const { flagged, checked: total } = await auditLinks(connection, { ...deps, onProgress: ({ checked: done, total: all }) => note(`Checking saved links ${done}/${all}`) });
    const queue = new Map(checked.notFound.filter(item => item.mediaType === "movie").map(item => [targetKey(item.mediaType, item.tvdbId), item]));
    // Titles this run just searched already have the best link it could find.
    const scanned = new Set(checked.links.map(link => targetKey(link.mediaType, link.tvdbId)));
    const older = flagged.filter(link => !scanned.has(targetKey(link.mediaType, link.tvdbId)));
    for (const link of older) queue.set(`${targetKey(link.mediaType, link.tvdbId)}:${link.scope}`, link);
    const results = [];
    for (const item of queue.values()) {
      try { results.push(...await retryTitle(connection, item, deps)); }
      catch (error) { results.push({ ...item, status: "failed", detail: error instanceof Error ? error.message : undefined }); }
      note(describeResult(results.at(-1)));
    }
    const fixed = results.filter(result => result.status === "replaced" || result.status === "added");
    say(`Published. Checked ${total} saved links: ${flagged.length} flagged, ${flagged.length - older.length} of them from this run. Retried ${queue.size}, ${fixed.length} got a new link.`);
    for (const line of [...list("New from retry", fixed, describeResult), ...list("Still open", results.filter(result => !fixed.includes(result)), describeResult)]) say(line);
    return { checked, results };
  } finally { await new Promise(resolve => { log.end(resolve); }); }
}
