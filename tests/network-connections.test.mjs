import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { currentOriginKind, loadConnectionSettings, normalizeConnectionSettings, saveConnectionSettings } from "../modules/network/connections.ts";

function settings(overrides = {}) { return normalizeConnectionSettings({ serverId: "server_test", serverName: "Novi Test", publicUrl: "https://novi.example", lanUrls: ["https://novi.home.arpa"], trustedProxyCidrs: ["127.0.0.1/32"], lanNetworks: ["192.168.0.0/16"], discoveryEnabled: true, requireHttps: true, revision: 1, ...overrides }); }

test("connection origins are normalized and classified", () => {
  const value = settings();
  assert.equal(value.publicUrl, "https://novi.example");
  assert.equal(currentOriginKind("https://novi.home.arpa/library", value), "lan");
  assert.equal(currentOriginKind("https://novi.example/title", value), "public");
  assert.throws(() => settings({ lanUrls: ["http://192.168.1.2:3000"] }), /HTTPS is required/);
  assert.throws(() => settings({ publicUrl: "https://user:secret@novi.example" }), /without credentials or paths/);
});

test("connection settings persist with stable server identity and revisions", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-connections-")); const database = createLocalD1(join(root, "novi.sqlite3")); const previous = process.env.NOVI_SERVER_ID; delete process.env.NOVI_SERVER_ID;
  try {
    const initial = await loadConnectionSettings(database);
    const saved = await saveConnectionSettings(database, { serverName: "Home Server", publicUrl: "https://novi.example", lanUrls: ["http://192.168.1.20:3000"], lanNetworks: ["192.168.0.0/16"], trustedProxyCidrs: [], discoveryEnabled: true, requireHttps: false });
    assert.equal(saved.serverId, initial.serverId); assert.equal(saved.revision, initial.revision + 1);
    assert.equal((await loadConnectionSettings(database)).lanUrls[0], "http://192.168.1.20:3000");
  } finally { if (previous === undefined) delete process.env.NOVI_SERVER_ID; else process.env.NOVI_SERVER_ID = previous; database.close(); await rm(root, { recursive: true, force: true }); }
});
