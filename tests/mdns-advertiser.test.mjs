import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMdnsPacket } from "../services/mdns-advertiser.mjs";

test("mDNS advertises the Novi service identity without credentials", () => {
  const packet = buildMdnsPacket({ serverId: "server_12345678", serverName: "Living Room", port: 3000, secure: false, revision: 4 });
  const text = packet.toString("latin1"); assert.match(text, /_novi/); assert.match(text, /server_12345678/); assert.match(text, /revision=4/); assert.equal(text.includes("token="), false); assert.ok(packet.length < 1400);
});
