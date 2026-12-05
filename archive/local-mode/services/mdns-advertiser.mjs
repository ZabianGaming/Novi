import { createSocket } from "node:dgram";
import { hostname, networkInterfaces } from "node:os";

const MULTICAST = "224.0.0.251";
const MDNS_PORT = 5353;
const SERVICE = "_novi._tcp.local";

export class MdnsAdvertiser {
  constructor({ serverId, serverName = "Novi", port = 3000, secure = false, revision = 1 } = {}) { this.serverId = safeText(serverId, "novi-local"); this.serverName = safeText(serverName, "Novi"); this.port = validPort(port); this.secure = secure === true; this.revision = Math.max(1, Number(revision) || 1); this.socket = null; this.timer = null; }
  start() {
    if (this.socket) return this;
    const socket = createSocket({ type: "udp4", reuseAddr: true }); this.socket = socket;
    socket.on("error", () => this.close());
    socket.on("message", (message) => { if (containsDnsName(message, SERVICE)) this.announce(); });
    socket.bind(MDNS_PORT, "0.0.0.0", () => { try { socket.addMembership(MULTICAST); socket.setMulticastTTL(255); this.announce(); this.timer = setInterval(() => this.announce(), 60_000); this.timer.unref(); } catch { this.close(); } });
    return this;
  }
  update({ serverId, serverName, port, secure, revision } = {}) { this.serverId=safeText(serverId,this.serverId);this.serverName=safeText(serverName,this.serverName);this.port=validPort(port??this.port);this.secure=secure===true;this.revision=Math.max(1,Number(revision)||this.revision);this.announce();return this; }
  announce() { if (!this.socket) return; const packet = buildMdnsPacket({ serverId: this.serverId, serverName: this.serverName, port: this.port, secure: this.secure, revision: this.revision }); this.socket.send(packet, MDNS_PORT, MULTICAST, () => {}); }
  close() { if (this.timer) clearInterval(this.timer); this.timer = null; const socket = this.socket; this.socket = null; try { socket?.close(); } catch { /* Socket may already be closed. */ } }
}

export function buildMdnsPacket({ serverId, serverName, port, secure = false, revision = 1 }) {
  const instance = `${dnsLabel(serverName)}-${String(serverId).slice(-8)}.${SERVICE}`; const target = `${dnsLabel(hostname() || "novi")}.local`; const addresses = localIpv4();
  const answers = [record(SERVICE, 12, dnsName(instance)), record(instance, 33, srvData(validPort(port), target)), record(instance, 16, txtData([`id=${safeText(serverId, "novi-local")}`, `name=${safeText(serverName, "Novi")}`, `path=/`, `https=${secure ? 1 : 0}`, `revision=${Math.max(1, Number(revision) || 1)}`])), ...addresses.map((address) => record(target, 1, Buffer.from(address.split(".").map(Number))))];
  const header = Buffer.alloc(12); header.writeUInt16BE(0x8400, 2); header.writeUInt16BE(answers.length, 6); return Buffer.concat([header, ...answers]);
}

function record(name, type, data) { const head = Buffer.alloc(10); head.writeUInt16BE(type, 0); head.writeUInt16BE(0x8001, 2); head.writeUInt32BE(120, 4); head.writeUInt16BE(data.length, 8); return Buffer.concat([dnsName(name), head, data]); }
function srvData(port, target) { const head = Buffer.alloc(6); head.writeUInt16BE(port, 4); return Buffer.concat([head, dnsName(target)]); }
function txtData(values) { return Buffer.concat(values.map((value) => { const bytes = Buffer.from(value.slice(0, 255)); return Buffer.concat([Buffer.from([bytes.length]), bytes]); })); }
function dnsName(value) { const labels = value.replace(/\.$/, "").split(".").map((label) => Buffer.from(label)); return Buffer.concat([...labels.map((label) => Buffer.concat([Buffer.from([label.length]), label])), Buffer.from([0])]); }
function dnsLabel(value) { return safeText(value, "Novi").replace(/[^A-Za-z0-9-]/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "Novi"; }
function safeText(value, fallback) { const text = [...String(value || fallback)].filter((character) => { const code=character.charCodeAt(0);return code>31&&code!==127; }).join("").trim(); return text.slice(0, 120) || fallback; }
function validPort(value) { const number = Number(value); return Number.isSafeInteger(number) && number > 0 && number <= 65535 ? number : 3000; }
function localIpv4() { return [...new Set(Object.values(networkInterfaces()).flat().filter((entry) => entry?.family === "IPv4" && !entry.internal).map((entry) => entry.address))].slice(0, 8); }
function containsDnsName(packet, value) { return packet.toString("latin1").toLowerCase().includes(value.toLowerCase().replace(/\./g, "")) || value.split(".").every((label) => packet.includes(Buffer.from(label))); }
