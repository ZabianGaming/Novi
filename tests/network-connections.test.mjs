import assert from "node:assert/strict";
import { test } from "node:test";
import { currentOriginKind, normalizeConnectionSettings } from "../modules/network/connections.ts";

function settings(overrides = {}) { return normalizeConnectionSettings({ serverId: "server_test", serverName: "Novi Test", publicUrl: "https://novi.example", lanUrls: ["https://novi.home.arpa"], trustedProxyCidrs: ["127.0.0.1/32"], lanNetworks: ["192.168.0.0/16"], discoveryEnabled: true, requireHttps: true, revision: 1, ...overrides }); }

test("connection origins are normalized and classified", () => {
  const value = settings();
  assert.equal(value.publicUrl, "https://novi.example");
  assert.equal(currentOriginKind("https://novi.home.arpa/library", value), "lan");
  assert.equal(currentOriginKind("https://novi.example/title", value), "public");
  assert.throws(() => settings({ lanUrls: ["http://192.168.1.2:3000"] }), /HTTPS is required/);
  assert.throws(() => settings({ publicUrl: "https://user:secret@novi.example" }), /without credentials or paths/);
});

