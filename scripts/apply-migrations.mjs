import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Applies pending supabase/migrations/*.sql files to the hosted Supabase project
 * (shared by preview and production) through the Supabase Management API, in
 * filename order, and records each one in public.novi_schema_migrations.
 *
 *   npm run db:migrate -- --status          list applied and pending files
 *   npm run db:migrate -- --dry-run         check pending files without applying them
 *   npm run db:migrate                      apply pending files
 *   npm run db:migrate -- --baseline <file> record files up to <file> as already applied
 *
 * Needs SUPABASE_URL and SUPABASE_ACCESS_TOKEN (a personal access token) in the
 * environment or .env.local. Production runs older code against the same schema,
 * so files that drop or truncate anything are refused unless --allow-destructive
 * is passed for an owner-approved change.
 */
const TRACKING = `create table if not exists public.novi_schema_migrations (
  name text primary key,
  checksum text not null,
  applied_at timestamptz not null default now()
);
alter table public.novi_schema_migrations enable row level security;
revoke all on public.novi_schema_migrations from public, anon, authenticated;`;

const NAME = /^\d{12}_[a-z0-9_]+\.sql$/;
const DESTRUCTIVE = /\b(drop\s+(table|schema|column|view|materialized\s+view|type)|truncate|alter\s+table\s+[^;]*\bdrop\b)/i;
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;
export const checksum = (sql) => createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
export const destructive = (sql) => DESTRUCTIVE.test(sql.replace(/--.*$/gm, ""));

export function projectRef(url) {
  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(String(url ?? "").trim());
  if (!match) throw new Error("SUPABASE_URL must be the hosted project URL (https://<ref>.supabase.co).");
  return match[1];
}

export function managementQuery({ ref, token, fetch = globalThis.fetch }) {
  if (!token) throw new Error("Set SUPABASE_ACCESS_TOKEN (a Supabase personal access token) in .env.local to apply migrations.");
  return async (query) => {
    const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ query }),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = text;
      try { message = JSON.parse(text).message ?? text; } catch { /* plain text */ }
      throw new Error(`Supabase rejected the query (${response.status}): ${String(message).slice(0, 2000)}`);
    }
    return text ? JSON.parse(text) : [];
  };
}

/** Plans and optionally applies the pending migrations. Returns what happened, for the caller to print. */
export async function migrate({ query, files, mode = "apply", baseline, allowDestructive = false }) {
  await query(TRACKING);
  const applied = new Map((await query("select name, checksum from public.novi_schema_migrations order by name"))
    .map((row) => [row.name, row.checksum]));
  const changed = files.filter((file) => applied.has(file.name) && applied.get(file.name) !== file.checksum).map((file) => file.name);
  if (mode === "baseline") {
    if (!files.some((file) => file.name === baseline)) throw new Error(`No migration named ${baseline}.`);
    const recorded = files.filter((file) => file.name <= baseline && !applied.has(file.name));
    if (recorded.length) await query(`insert into public.novi_schema_migrations (name, checksum) values ${recorded
      .map((file) => `(${literal(file.name)}, ${literal(file.checksum)})`).join(", ")} on conflict (name) do nothing;`);
    return { recorded: recorded.map((file) => file.name), changed };
  }
  const pending = files.filter((file) => !applied.has(file.name));
  if (!applied.size && pending.length) throw new Error("Nothing is recorded as applied yet. Record what the database already has with --baseline <file> first.");
  const latest = [...applied.keys()].sort().at(-1);
  const early = pending.filter((file) => file.name < latest).map((file) => file.name);
  if (early.length) throw new Error(`These migrations sort before the latest applied one (${latest}); rename them to a later timestamp: ${early.join(", ")}`);
  const refused = pending.filter((file) => destructive(file.sql)).map((file) => file.name);
  if (refused.length && !allowDestructive) throw new Error(`These migrations drop or truncate something and need the owner's approval (--allow-destructive): ${refused.join(", ")}`);
  if (mode !== "apply") return { applied: [...applied.keys()], pending: pending.map((file) => file.name), changed };
  const done = [];
  for (const file of pending) {
    try { await query(file.sql); }
    catch (error) { throw new Error(`${file.name} failed and was not recorded${done.length ? ` (applied first: ${done.join(", ")})` : ""}. ${error.message}`); }
    await query(`insert into public.novi_schema_migrations (name, checksum) values (${literal(file.name)}, ${literal(file.checksum)}) on conflict (name) do nothing;`);
    done.push(file.name);
  }
  return { appliedNow: done, changed };
}

export async function migrationFiles(directory = resolve("supabase/migrations")) {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  const bad = names.filter((name) => !NAME.test(name));
  if (bad.length) throw new Error(`Unexpected migration file names: ${bad.join(", ")}`);
  return Promise.all(names.map(async (name) => {
    const sql = await readFile(join(directory, name), "utf8");
    return { name, sql, checksum: checksum(sql) };
  }));
}

async function main(args) {
  if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error("Apply migrations from the local checkout, not CI.");
  const flag = (name) => args.includes(name);
  const baselineAt = args.indexOf("--baseline");
  const mode = baselineAt >= 0 ? "baseline" : flag("--status") ? "status" : flag("--dry-run") ? "dry-run" : "apply";
  const query = managementQuery({ ref: projectRef(process.env.SUPABASE_URL), token: process.env.SUPABASE_ACCESS_TOKEN });
  const result = await migrate({ query, files: await migrationFiles(), mode, baseline: args[baselineAt + 1], allowDestructive: flag("--allow-destructive") });
  if (result.changed.length) console.warn(`Warning: these applied migrations were edited afterwards and are not re-run: ${result.changed.join(", ")}`);
  if (mode === "baseline") console.log(result.recorded.length ? `Recorded as already applied: ${result.recorded.join(", ")}` : "Nothing new to record.");
  else if (mode === "apply") console.log(result.appliedNow.length ? `Applied: ${result.appliedNow.join(", ")}` : "The database is up to date.");
  else {
    if (mode === "status") console.log(`Applied: ${result.applied.length} (latest ${result.applied.at(-1) ?? "none"})`);
    console.log(result.pending.length ? `Pending: ${result.pending.join(", ")}` : "Nothing pending.");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
