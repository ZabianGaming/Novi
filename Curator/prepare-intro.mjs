import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { versionAccountScope } from "../modules/acquisition/version-store.ts";
import { lookupTheIntroDb, theIntroDbEpisode } from "../modules/playback/theintrodb.ts";
import { TorBoxClient, assertBrowserSafeTorBoxUrl } from "../modules/torbox/client.ts";
import { resolvePublishServer } from "./torrent-curation-publish.mjs";
import { introAudio, introFramesPerSecond, introRuntime, matchIntroAudio } from "./intro-fingerprint.mjs";

class InputError extends Error {}

try {
  await prepareIntro();
} catch (error) {
  console.error(error instanceof InputError ? error.message : "Intro preparation failed. Check the Curator configuration and try again.");
  process.exitCode = 1;
}

function itemKey(series, season, episode) {
  return `item_series_tvdb_${series}_s${season}_e${episode}`;
}

function candidates(series, season, episode) {
  const nearby = [itemKey(series, season, episode)];
  for (const offset of [-1, 1, -2, 2]) if (episode + offset > 0) nearby.push(itemKey(series, season, episode + offset));
  for (const offset of [-1, 1]) if (season + offset > 0) {
    for (const number of [episode, episode - 1, episode + 1]) if (number > 0) nearby.push(itemKey(series, season + offset, number));
  }
  return nearby;
}

function release(session) {
  const source = /^source_torbox_(\d+)_(\d+)$/.exec(session.source_id);
  if (!source || !session.plan_json?.signature?.startsWith("torbox-direct:")) return;
  return { torrentId: Number(source[1]), fileId: Number(source[2]), timeline: session.plan_json.protocol === "file" ? "original" : "torbox-provider" };
}

function episodeCoordinates(value) {
  return /^s([1-9]\d{0,2})e([1-9]\d{0,3})$/i.exec(value ?? "")?.slice(1).map(Number);
}

async function prepareIntro() {
  const { values } = parseArgs({
    options: { series: { type: "string" }, episode: { type: "string" }, reference: { type: "string" }, target: { type: "string" }, publish: { type: "boolean" }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log("Usage: npm run curate:intro -- --target dev|production --series TVDB_ID --episode S2E4 [--reference S1E4] [--publish]");
    return;
  }
  const coords = episodeCoordinates(values.episode);
  const preferredReference = episodeCoordinates(values.reference);
  if (!/^[1-9]\d{0,11}$/.test(values.series ?? "") || !coords || values.reference && !preferredReference || !["dev", "production"].includes(values.target)) {
    throw new InputError("Supply --target dev or production, a numeric --series TVDB ID and an --episode such as S2E4.");
  }
  const [season, episode] = coords;
  const item = itemKey(values.series, season, episode);
  const ids = candidates(values.series, season, episode);
  if (preferredReference) ids.unshift(itemKey(values.series, ...preferredReference));
  const profile = await readFile(".novi/cloud-shared-preview-secrets.json", "utf8").then(JSON.parse).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const origin = new URL(process.env.SUPABASE_URL || profile?.SUPABASE_URL).origin;
  const server = resolvePublishServer(values.target, origin, process.env, profile);
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || profile?.SUPABASE_SECRET_KEY || profile?.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new InputError("Configure the Curator's Supabase service credential.");
  const account = await versionAccountScope();
  if (!account) throw new InputError("Configure the same TorBox account that plays this episode.");
  const db = createClient(origin, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("novi_playback_sessions").select("item_id,source_id,plan_json")
    .eq("server_id", server).in("item_id", ids).gte("position_seconds", 5)
    .order("created_at", { ascending: false }).limit(80).abortSignal(AbortSignal.timeout(7000));
  if (error) throw Error("Session read failed.");
  const unique = new Map();
  for (const session of data ?? []) {
    const info = release(session);
    if (!info || session.plan_json.sourcePreparation?.accountScope !== account) continue;
    const key = `${session.item_id}:${session.source_id}:${info.timeline}`;
    if (!unique.has(key)) unique.set(key, { ...session, ...info });
  }
  const available = [...unique.values()];
  const target = available.find(entry => entry.item_id === item);
  if (!target) throw new InputError("No played TorBox file for this episode was found on the selected server and account.");
  const torbox = new TorBoxClient();
  async function media(entry) {
    const source = entry.timeline === "original" ? await torbox.getStreamSource(entry.torrentId, entry.fileId)
      : await torbox.getProviderStreamSource(entry.torrentId, entry.fileId);
    assertBrowserSafeTorBoxUrl(source.url);
    return source.url;
  }
  const url = await media(target);
  const duration = await introRuntime(url);
  console.log(`Analyzing ${values.episode} · ${duration.toFixed(2)}s runtime · ${target.timeline}`);
  const references = available.filter(entry => entry !== target).sort((a, b) => ids.indexOf(a.item_id) - ids.indexOf(b.item_id)).slice(0, 3);
  if (target.timeline === "torbox-provider" && !references.some(entry => entry.source_id === target.source_id && entry.timeline === "original")) {
    references.splice(preferredReference ? 1 : 0, 0, { ...target, timeline: "original" });
  }
  for (const reference of references) {
    const sameFile = reference.source_id === target.source_id;
    const result = await matchReference(reference, url, duration, sameFile, media).catch(() => ({ reason: "audio sample unavailable" }));
    const coordinates = theIntroDbEpisode(reference.item_id);
    if ("reason" in result) {
      console.log(`Reference S${coordinates.season}E${coordinates.episode} · ${result.reason}`);
      continue;
    }
    if (values.publish) {
      const { error: saveError } = await db.from("novi_fingerprinted_intro_markers").upsert({
        server_id: server, account_scope: account, item_id: item, source_id: target.source_id, timeline: target.timeline,
        start_seconds: result.start, end_seconds: result.end, duration_seconds: duration,
      }).abortSignal(AbortSignal.timeout(7000));
      if (saveError) throw Error("Marker write failed.");
    }
    console.log(`${values.publish ? "Published" : "Matched"} ${values.episode} · ${result.start.toFixed(2)}–${result.end.toFixed(2)}s · ${target.timeline} · reference S${coordinates.season}E${coordinates.episode} (${reference.timeline})`);
    return;
  }
  console.log(`No confirmed audio match for ${values.episode} across ${references.length} available reference files.`);
}

async function matchReference(reference, targetUrl, duration, sameFile, media) {
  const coordinates = theIntroDbEpisode(reference.item_id);
  if (!coordinates) return { reason: "episode unavailable" };
  const referenceUrl = await media(reference);
  const runtime = await introRuntime(referenceUrl);
  const { intro, status } = await lookupTheIntroDb(coordinates, Math.round(runtime * 1000));
  if (!intro) return { reason: `no verified intro (${status}, ${runtime.toFixed(2)}s)` };
  const length = intro.endSeconds - intro.startSeconds;
  if (length < 11 || length > 120 || intro.startSeconds > 360) return { reason: "intro outside analysis bounds" };
  const windowStart = Math.max(0, intro.startSeconds - 60);
  const windowLength = Math.min(intro.startSeconds + 60 + length - windowStart, duration / 2 - windowStart);
  if (windowLength < length) return { reason: "target timeline too short" };
  const [sample, active] = await Promise.all([
    introAudio(referenceUrl, intro.startSeconds, length),
    introAudio(targetUrl, windowStart, windowLength),
  ]);
  if (sample.length < (length - 0.5) * introFramesPerSecond) return { reason: `incomplete audio sample (${(sample.length / introFramesPerSecond).toFixed(1)} of ${length.toFixed(1)}s)` };
  // Allow a modest codec/downmix difference only when both URLs came from
  // the same TorBox file and their independently measured runtimes agree.
  const match = matchIntroAudio(sample, active, sameFile && Math.abs(runtime - duration) <= 2 ? 0.84 : 0.90);
  if (match === null) return { reason: "no unique full-length audio match" };
  // Round inward so quantization cannot extend the skip beyond the matched audio.
  const start = windowStart + match + 0.125;
  const end = windowStart + match + length - 0.125;
  return end <= duration / 2 ? { start, end } : { reason: "match outside target intro range" };
}
