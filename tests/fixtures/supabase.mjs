// A Supabase stand-in for tests: the real migrations in PGlite, reached through
// a PostgREST-compatible fetch handler, so supabase-js runs the production code
// paths against real SQL, constraints, functions and row-level security.
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const migrationsDirectory = new URL("../../supabase/migrations/", import.meta.url);
const { version } = JSON.parse(await readFile(new URL("../../node_modules/@electric-sql/pglite/package.json", import.meta.url), "utf8"));

// Supabase's own objects that the migrations rely on, plus its default grants.
const PLATFORM = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth; grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}'::jsonb, raw_user_meta_data jsonb not null default '{}'::jsonb, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated, service_role;
`;

async function schemaTemplate() {
  const names = (await readdir(migrationsDirectory)).filter((name) => name.endsWith(".sql")).sort();
  const sources = await Promise.all(names.map((name) => readFile(new URL(name, migrationsDirectory), "utf8")));
  const hash = createHash("sha256").update(version).update(PLATFORM);
  names.forEach((name, index) => hash.update(name).update(sources[index]));
  const path = join(tmpdir(), `novi-supabase-template-${hash.digest("hex").slice(0, 16)}.tar`);
  try { return new Blob([await readFile(path)]); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const seed = await PGlite.create();
  await seed.exec(PLATFORM);
  for (const [index, sql] of sources.entries()) {
    try { await seed.exec(sql); } catch (error) { throw new Error(`Migration ${names[index]} failed in the Supabase fixture: ${error.message}`); }
  }
  const dump = await seed.dumpDataDir("none");
  await seed.close();
  const partial = `${path}.${process.pid}.partial`;
  await writeFile(partial, Buffer.from(await dump.arrayBuffer()));
  await rename(partial, path).catch(() => rm(partial, { force: true }));
  return dump;
}
let template;

/** Matches TEST_ACCOUNT in modules/accounts/supabase-server.ts. */
export const TEST_ACCOUNT_ID = "00000000-0000-4000-8000-000000000001";
const SECRET_KEY = "sb_secret_fixture_key";
const PUBLISHABLE_KEY = "sb_publishable_fixture_key";
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A started fixture. `install()` routes `url` requests made through global fetch to it. */
export async function supabaseFixture({ url = "https://supabase.fixture.test", serverId = "fixture-server" } = {}) {
  template ??= schemaTemplate();
  const pg = new PGlite({ loadDataDir: await template });
  await pg.exec("set timezone = 'UTC'"); // PostgREST reports timestamps in UTC.
  const requests = [];
  let failNext = null;
  let queue = Promise.resolve();
  const serial = (work) => { const run = queue.then(work, work); queue = run.catch(() => {}); return run; };

  async function handle(request) {
    const target = new URL(request.url);
    requests.push({ method: request.method, path: target.pathname, search: target.search });
    if (failNext) { const response = failNext(request); failNext = null; if (response) return response; }
    const role = roleFor(request);
    if (target.pathname.startsWith("/auth/v1/")) return serial(() => authResponse(pg, request, target, role));
    const match = /^\/rest\/v1\/(rpc\/)?([a-z_][a-z0-9_]*)$/.exec(target.pathname);
    if (!match) return problem(404, "PGRST125", `Unknown path ${target.pathname}`);
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.text();
    try {
      return await serial(() => transaction(pg, role, () => match[1] ? rpc(pg, match[2], body ? JSON.parse(body) : {}, request) : table(pg, match[2], request, target, body)));
    } catch (error) { return postgresProblem(error); }
  }

  const fixture = {
    pg, url, serverId, requests,
    env: { SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: SECRET_KEY, NOVI_SERVER_ID: serverId },
    secretKey: SECRET_KEY, publishableKey: PUBLISHABLE_KEY,
    /** An unsigned user access token; the fixture trusts its `sub` claim. */
    tokenFor(userId, claims = {}) { return `${base64url({ alg: "none", typ: "JWT" })}.${base64url({ sub: userId, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}.fixture`; },
    async addUser(id, email = `${id.slice(0, 8)}@fixture.test`, appMetadata = {}) {
      await pg.query("insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3::jsonb) on conflict (id) do nothing", [id, email, JSON.stringify(appMetadata)]);
    },
    /**
     * Point the app's test mode at this project as its fixed test account
     * (`TEST_ACCOUNT` in modules/accounts/supabase-server.ts). Returns a restore function.
     */
    async useAsTestAccount() {
      await fixture.addUser(TEST_ACCOUNT_ID, "owner@novi.invalid");
      const keys = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID", "NOVI_TEST_SUPABASE_TOKEN", "NOVI_CONFIG_ENCRYPTION_KEY"];
      const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
      Object.assign(process.env, { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: SECRET_KEY, NOVI_SERVER_ID: serverId, NOVI_TEST_SUPABASE_TOKEN: fixture.tokenFor(TEST_ACCOUNT_ID, { email: "owner@novi.invalid" }), NOVI_CONFIG_ENCRYPTION_KEY: process.env.NOVI_CONFIG_ENCRYPTION_KEY || "fixture-configuration-key-at-least-32-characters" });
      delete globalThis.__NOVI_RUNTIME_CONFIGURATION__; // Settings belong to this project, not one loaded earlier.
      const uninstall = fixture.install();
      return () => { uninstall(); delete globalThis.__NOVI_RUNTIME_CONFIGURATION__; for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } };
    },
    /** A supabase-js client signed in as `userId`. */
    clientFor(userId, email = `${userId.slice(0, 8)}@fixture.test`) {
      return createClient(url, PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { headers: { Authorization: `Bearer ${fixture.tokenFor(userId, { email })}` } } });
    },
    /**
     * Run `work` as a signed-in account, the way a request scopes it in the app.
     * Tests that call this import "./fixtures/register.mjs" first (app modules on
     * the Supabase path use bundler-style imports). Never load that hook in a
     * process that runs the built worker: its request handling breaks under it.
     */
    async as(userId, work, role = "viewer") {
      const { withVerifiedNoviAccount } = await import("../../modules/accounts/supabase-server.ts");
      const email = `${userId.slice(0, 8)}@fixture.test`;
      return withVerifiedNoviAccount(fixture.clientFor(userId, email), { id: userId, email, displayName: userId, role }, work);
    },
    /** Make the next request fail; return a Response, or nothing to let it through. */
    failNext(handler) { failNext = handler; },
    handle,
    install() {
      const previous = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        return new URL(request.url).origin === new URL(url).origin ? handle(request) : previous(input, init);
      };
      return () => { globalThis.fetch = previous; };
    },
    async close() { await queue; await pg.close(); },
  };
  return fixture;
}

function roleFor(request) {
  const bearer = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const key = request.headers.get("apikey");
  if (bearer === SECRET_KEY || (!bearer && key === SECRET_KEY)) return { role: "service_role", sub: null };
  const parts = bearer.split(".");
  if (parts.length === 3) {
    try { const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); if (claims.sub) return { role: "authenticated", sub: claims.sub, claims }; } catch { /* anonymous */ }
  }
  return { role: "anon", sub: null };
}

/** Enough of GoTrue for `auth.getUser()` and `auth.updateUser({ data })` with a fixture token. */
async function authResponse(pg, request, target, role) {
  if (target.pathname !== "/auth/v1/user" || !role.sub) return problem(401, "no_authorization", "This fixture only answers /auth/v1/user for a signed-in token.");
  if (request.method === "PUT") {
    const body = await request.json();
    if (body.data) await pg.query("update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb where id = $1", [role.sub, JSON.stringify(body.data)]);
  }
  const row = (await pg.query("select email, raw_app_meta_data as app, raw_user_meta_data as meta, created_at from auth.users where id = $1", [role.sub])).rows[0];
  if (!row) return problem(404, "user_not_found", "User not found");
  return Response.json({ id: role.sub, aud: "authenticated", role: "authenticated", email: row.email, app_metadata: row.app, user_metadata: row.meta, created_at: row.created_at });
}

async function transaction(pg, role, work) {
  await pg.exec("begin");
  try {
    await pg.query(`set local role ${role.role}`);
    await pg.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)", [role.sub ?? "", role.role]);
    const response = await work();
    await pg.exec(response.status < 400 ? "commit" : "rollback");
    return response;
  } catch (error) { await pg.exec("rollback"); throw error; }
}

const identifier = (value) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw Object.assign(new Error(`Unsupported identifier ${value}`), { fixture: 400 });
  return `"${value}"`;
};

// ---- Tables ---------------------------------------------------------------

async function table(pg, name, request, target, body) {
  const columns = await tableColumns(pg, name);
  if (!columns.size) return problem(404, "PGRST205", `Could not find the table 'public.${name}' in the schema cache`);
  const params = [];
  const add = (value) => { params.push(value); return `$${params.length}`; };
  const where = filters(target.searchParams, add, columns);
  const embedded = embeddedFilters(target.searchParams);
  const prefer = request.headers.get("prefer") || "";
  const representation = request.method === "GET" || request.method === "HEAD" || /return=representation/.test(prefer);
  const select = target.searchParams.get("select") || "*";
  const single = /vnd\.pgrst\.object/.test(request.headers.get("accept") || "");
  const headers = {};
  let rowsSql; let cte = "";
  if (request.method === "GET" || request.method === "HEAD") {
    const projected = await projection(pg, name, "_r", select, add, embedded);
    const inner = projected.inner.length ? projected.inner.join(" and ") : "";
    const clauses = [where, inner].filter(Boolean).join(" and ");
    rowsSql = `select ${projected.sql} from public.${identifier(name)} _r${clauses ? ` where ${clauses}` : ""}${order(target.searchParams.get("order"))}${paging(target.searchParams)}`;
    if (/count=(exact|planned|estimated)/.test(prefer)) {
      const total = (await pg.query(`select count(*)::int as n from public.${identifier(name)} _r${clauses ? ` where ${clauses}` : ""}`, params)).rows[0].n;
      headers["content-range"] = `*/${total}`;
    }
  } else if (request.method === "POST") {
    const payload = JSON.parse(body || "[]"); const rows = Array.isArray(payload) ? payload : [payload];
    const keys = target.searchParams.get("columns")?.split(",").map((key) => key.replace(/"/g, "")) ?? [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const list = keys.map(identifier).join(", ");
    const conflict = target.searchParams.get("on_conflict")?.split(",") ?? (await primaryKey(pg, name));
    const upsert = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
    const onConflict = upsert === "ignore" ? ` on conflict (${conflict.map(identifier).join(", ")}) do nothing`
      : upsert === "merge" ? ` on conflict (${conflict.map(identifier).join(", ")}) do update set ${keys.map((key) => `${identifier(key)} = excluded.${identifier(key)}`).join(", ") || `${identifier(conflict[0])} = excluded.${identifier(conflict[0])}`}` : "";
    const write = `insert into public.${identifier(name)} (${list}) select ${list} from json_populate_recordset(null::public.${identifier(name)}, ${add(JSON.stringify(rows))}::json)${onConflict} returning *`;
    cte = `_w as (${write})`; rowsSql = `select ${(await projection(pg, name, "_r", select, add)).sql} from _w _r`;
  } else if (request.method === "PATCH") {
    const payload = JSON.parse(body || "{}"); const keys = Object.keys(payload);
    const write = `update public.${identifier(name)} _r set (${keys.map(identifier).join(", ")}) = (select ${keys.map(identifier).join(", ")} from json_populate_record(null::public.${identifier(name)}, ${add(JSON.stringify(payload))}::json))${where ? ` where ${where}` : ""} returning _r.*`;
    if (!keys.length) return problem(400, "PGRST102", "Empty update");
    cte = `_w as (${write})`; rowsSql = `select ${(await projection(pg, name, "_r", select, add)).sql} from _w _r`;
  } else if (request.method === "DELETE") {
    cte = `_w as (delete from public.${identifier(name)} _r${where ? ` where ${where}` : ""} returning _r.*)`; rowsSql = `select ${(await projection(pg, name, "_r", select, add)).sql} from _w _r`;
  } else return problem(405, "PGRST117", `Unsupported method ${request.method}`);
  const rows = JSON.parse((await pg.query(`with ${cte ? `${cte}, ` : ""}_p as (${rowsSql}) select coalesce(json_agg(_p), '[]'::json)::text as body from _p`, params)).rows[0].body);
  if (!representation) return new Response(null, { status: request.method === "POST" ? 201 : 204, headers });
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  if (single) {
    if (rows.length !== 1) return problem(406, "PGRST116", "JSON object requested, multiple (or no) rows returned", `The result contains ${rows.length} rows`);
    return json(rows[0], request.method === "POST" ? 201 : 200, headers);
  }
  return json(rows, request.method === "POST" ? 201 : 200, headers);
}

async function tableColumns(pg, name) {
  const result = await pg.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [name]);
  return new Set(result.rows.map((row) => row.column_name));
}

async function primaryKey(pg, name) {
  const result = await pg.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = $1::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`, [`public.${name}`]);
  return result.rows.map((row) => row.attname);
}

/** Split a PostgREST select list at top-level commas. */
function splitTop(value) {
  const parts = []; let depth = 0; let current = "";
  for (const char of value) {
    if (char === "(") depth += 1; if (char === ")") depth -= 1;
    if (char === "," && depth === 0) { parts.push(current.trim()); current = ""; } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** Columns plus embedded relations, built the way PostgREST does: correlated json subqueries. */
async function projection(pg, name, alias, select, add, embedded = {}) {
  const parts = splitTop(select.replace(/\s+/g, ""));
  const out = []; const inner = [];
  for (const part of parts) {
    const embed = /^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*)(?:!([a-z_]+))?\((.*)\)$/i.exec(part);
    if (!embed) {
      if (part === "*") { out.push(`${alias}.*`); continue; }
      const [, label, column, cast] = /^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*(?:->>?[a-z_0-9]+)?)(?:::([a-z0-9_]+))?$/i.exec(part) ?? [];
      if (!column) throw Object.assign(new Error(`Unsupported select ${part}`), { fixture: 400 });
      const [base, ...path] = column.split(/->>?/);
      const arrows = column.match(/->>?/g) ?? [];
      const expression = `${alias}.${identifier(base)}${path.map((key, index) => `${arrows[index]}'${key}'`).join("")}`;
      out.push(`${cast ? `(${expression})::${cast}` : expression} as ${identifier(label ?? path.at(-1) ?? base)}`);
      continue;
    }
    const [, label, child, hint, innerSelect] = embed;
    const relation = await relationBetween(pg, name, child);
    const childAlias = `_${child}`;
    const columns = (await projection(pg, child, childAlias, innerSelect || "*", add)).sql;
    const join = [...relation.columns.map(([parentColumn, childColumn]) => `${childAlias}.${identifier(childColumn)} = ${alias}.${identifier(parentColumn)}`),
      ...(embedded[label ?? child] ?? []).map(([key, value]) => condition(key, value, add, null, childAlias))].join(" and ");
    const subquery = relation.many
      ? `(select coalesce(json_agg(_e), '[]'::json) from (select ${columns} from public.${identifier(child)} ${childAlias} where ${join}) _e)`
      : `(select row_to_json(_e) from (select ${columns} from public.${identifier(child)} ${childAlias} where ${join} limit 1) _e)`;
    out.push(`${subquery} as ${identifier(label ?? child)}`);
    if (hint === "inner") inner.push(`exists (select 1 from public.${identifier(child)} ${childAlias} where ${join})`);
  }
  return { sql: out.join(", "), inner };
}

async function relationBetween(pg, parent, child) {
  const result = await pg.query(`select c.conrelid::regclass::text as source, c.confrelid::regclass::text as target,
      array(select a.attname from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i) as source_columns,
      array(select a.attname from unnest(c.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.i) as target_columns
    from pg_constraint c where c.contype = 'f' and ((c.conrelid = $1::regclass and c.confrelid = $2::regclass) or (c.conrelid = $2::regclass and c.confrelid = $1::regclass))`, [`public.${parent}`, `public.${child}`]);
  const row = result.rows[0];
  if (!row) throw Object.assign(new Error(`No relationship between ${parent} and ${child}`), { fixture: 400, code: "PGRST200" });
  const childReferencesParent = row.source.replace(/^public\./, "") === child;
  const pairs = row.source_columns.map((column, index) => [column, row.target_columns[index]]);
  return childReferencesParent
    ? { many: true, columns: pairs.map(([childColumn, parentColumn]) => [parentColumn, childColumn]) }
    : { many: false, columns: pairs };
}

function embeddedFilters(searchParams) {
  const result = {};
  for (const [key, value] of searchParams) {
    const dot = key.indexOf(".");
    if (dot < 0 || RESERVED.has(key.slice(dot + 1)) || key.startsWith("not.")) continue;
    (result[key.slice(0, dot)] ??= []).push([key.slice(dot + 1), value]);
  }
  return result;
}

function order(value) {
  if (!value) return "";
  return ` order by ${value.split(",").map((part) => {
    const [column, ...modifiers] = part.split(".");
    return `${identifier(column)}${modifiers.includes("desc") ? " desc" : " asc"}${modifiers.includes("nullsfirst") ? " nulls first" : modifiers.includes("nullslast") ? " nulls last" : ""}`;
  }).join(", ")}`;
}

function paging(searchParams) {
  const limit = searchParams.get("limit"); const offset = searchParams.get("offset");
  return `${limit !== null ? ` limit ${Number(limit)}` : ""}${offset !== null ? ` offset ${Number(offset)}` : ""}`;
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
const OPERATORS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike" };

function filters(searchParams, add, columns) {
  const clauses = [];
  for (const [key, value] of searchParams) {
    if (RESERVED.has(key) || key.includes(".")) continue; // Embedded-resource modifiers are not filters here.
    if (key === "or" || key === "and" || key === "not.or" || key === "not.and") {
      const negate = key.startsWith("not."); const joiner = key.endsWith("or") ? " or " : " and ";
      clauses.push(`${negate ? "not " : ""}(${logical(value.slice(1, -1), add).join(joiner)})`);
      continue;
    }
    clauses.push(condition(key, value, add, columns));
  }
  return clauses.join(" and ");
}

function logical(body, add) {
  return splitTop(body).map((part) => {
    const group = /^(not\.)?(or|and)\((.*)\)$/.exec(part);
    if (group) return `${group[1] ? "not " : ""}(${logical(group[3], add).join(group[2] === "or" ? " or " : " and ")})`;
    const [column, ...rest] = part.split(".");
    return condition(column, rest.join("."), add);
  });
}

function columnExpression(key, alias = "_r") {
  const [base, ...path] = key.split(/->>?/);
  const arrows = key.match(/->>?/g) ?? [];
  return `${alias}.${identifier(base)}${path.map((name, index) => `${arrows[index]}'${name}'`).join("")}`;
}

function condition(key, raw, add, _columns, alias = "_r") {
  const column = columnExpression(key, alias);
  let value = raw; let negate = false;
  if (value.startsWith("not.")) { negate = true; value = value.slice(4); }
  const dot = value.indexOf(".");
  const operator = value.slice(0, dot); const operand = value.slice(dot + 1);
  let sql;
  if (operator in OPERATORS) sql = `${column} ${OPERATORS[operator]} ${add(operator.endsWith("like") ? operand.replace(/\*/g, "%") : operand)}`;
  else if (operator === "is") sql = `${column} is ${({ null: "null", true: "true", false: "false", unknown: "unknown" })[operand.toLowerCase()] ?? "null"}`;
  else if (operator === "in") sql = `${column}::text = any(${add(listValues(operand.slice(1, -1)))}::text[])`;
  else if (operator === "cs" || operator === "cd") {
    const symbol = operator === "cs" ? "@>" : "<@";
    sql = /^[[{"]/.test(operand) && /^[[{]/.test(operand) && isJson(operand) ? `${column}::jsonb ${symbol} ${add(operand)}::jsonb` : `${column} ${symbol} ${add(operand)}`;
  } else if (operator === "ov") sql = `${column} && ${add(operand)}`;
  else throw Object.assign(new Error(`Unsupported filter operator ${operator}`), { fixture: 400 });
  return negate ? `not (${sql})` : sql;
}

function isJson(value) { try { JSON.parse(value); return true; } catch { return false; } }

function listValues(body) {
  const values = []; let current = ""; let quoted = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === '"') { quoted = !quoted; continue; }
    if (char === "\\" && quoted) { current += body[++index]; continue; }
    if (char === "," && !quoted) { values.push(current); current = ""; continue; }
    current += char;
  }
  if (body.length) values.push(current);
  return values;
}

// ---- RPC ------------------------------------------------------------------

async function rpc(pg, name, args, request) {
  const candidates = (await pg.query(`select p.oid, p.proretset as set, t.typtype as kind, coalesce(p.proargnames, '{}') as names,
      coalesce(p.proargmodes::text[], '{}') as modes, array(select format_type(x, null) from unnest(p.proargtypes) x) as types
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype where n.nspname = 'public' and p.proname = $1`, [name])).rows;
  const given = Object.keys(args);
  const fn = candidates.find((candidate) => {
    const inputs = candidate.names.filter((_, index) => !candidate.modes.length || ["i", "b", "v"].includes(candidate.modes[index]));
    return given.every((key) => inputs.includes(key));
  });
  if (!fn) return problem(404, "PGRST202", `Could not find the function public.${name}(${given.join(", ")}) in the schema cache`);
  const inputNames = fn.names.filter((_, index) => !fn.modes.length || ["i", "b", "v"].includes(fn.modes[index]));
  const params = given.length ? [JSON.stringify(args)] : [];
  const call = `public.${identifier(name)}(${given.map((key) => {
    const type = fn.types[inputNames.indexOf(key)];
    // PostgREST passes a JSON null argument as SQL NULL.
    const value = type === "jsonb" || type === "json" ? `nullif($1::jsonb -> '${key}', 'null'::jsonb)::${type}`
      : type.endsWith("[]") ? `(case when jsonb_typeof($1::jsonb -> '${key}') = 'array' then (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text($1::jsonb -> '${key}') x) end)::${type}`
      : `($1::jsonb ->> '${key}')::${type}`;
    return `${identifier(key)} => ${value}`;
  }).join(", ")})`;
  let sql;
  if (fn.set) sql = fn.kind === "c" || fn.kind === "p" ? `select coalesce(json_agg(_t), '[]'::json)::text as body from ${call} _t` : `select coalesce(json_agg(_t.v), '[]'::json)::text as body from ${call} as _t(v)`;
  else sql = `select to_json(${call})::text as body`;
  let body = JSON.parse((await pg.query(sql, params)).rows[0].body ?? "null");
  // Column selection on RPC results (`?select=`) is not used by Novi, so it is not applied.
  if (/vnd\.pgrst\.object/.test(request.headers.get("accept") || "") && Array.isArray(body)) {
    if (body.length !== 1) return problem(406, "PGRST116", "JSON object requested, multiple (or no) rows returned");
    body = body[0];
  }
  return json(body, 200);
}

// ---- Responses ------------------------------------------------------------

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}
function problem(status, code, message, details = null) { return json({ code, message, details, hint: null }, status); }
function postgresProblem(error) {
  if (error.fixture) return problem(error.fixture, error.code ?? "PGRST100", error.message);
  const status = error.code === "23505" || error.code === "23503" ? 409 : error.code === "42501" ? 403 : error.code === "P0001" ? 400 : error.code === "42883" ? 404 : 400;
  return problem(status, error.code ?? "PGRST000", error.message, error.detail ?? null);
}
