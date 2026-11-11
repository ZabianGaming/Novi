"use client";

import { useEffect, useState } from "react";
import styles from "./user-settings.module.css";

interface Device { id: string; name: string; client: string; clientVersion: string; platform: string; lastSeenAt: string }

export function DeviceSettings() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/v1/devices", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Devices could not be loaded. Try again.");
      const value = await response.json() as { devices: Device[] };
      if (!controller.signal.aborted) { setDevices(value.devices); setError(""); }
    }).catch(() => { if (!controller.signal.aborted) setError("Devices could not be loaded. Try again."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);
  async function revoke(device: Device) {
    setRevoking(device.id); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/v1/devices/${encodeURIComponent(device.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Revoke failed");
      setDevices(current => current.filter(item => item.id !== device.id));
      setMessage(`${device.name} revoked.`);
    } catch { setError("The device could not be revoked. Try again."); }
    finally { setRevoking(null); }
  }
  return <section id="devices" className={styles.section} aria-labelledby="devices-heading">
    <h2 id="devices-heading">Devices</h2>
    <p>Playback devices registered to your account on this Novi server. Revoking a device expires its active playback sessions; it does not sign out the account.</p>
    {loading ? <p role="status">Loading devices…</p> : devices.length ?
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need access to scroll the device table.
      <div className={styles.tableViewport} role="region" aria-label="Registered playback devices" tabIndex={0}><table className={styles.deviceTable}>
      <thead><tr><th scope="col">Device</th><th scope="col">Platform</th><th scope="col">Client</th><th scope="col">Last seen</th><th scope="col">Action</th></tr></thead>
      <tbody>{devices.map(device => <tr key={device.id}>
        <th scope="row">{device.name}</th><td>{device.platform || "Unknown"}</td><td>{[device.client, device.clientVersion].filter(Boolean).join(" ") || "Unknown"}</td><td><time dateTime={device.lastSeenAt}>{new Date(device.lastSeenAt).toLocaleString()}</time></td>
        <td><button type="button" disabled={revoking !== null} onClick={() => void revoke(device)} aria-label={`Revoke ${device.name}`}>{revoking === device.id ? "Revoking…" : "Revoke"}</button></td>
      </tr>)}</tbody>
    </table></div> : !error ? <p>No playback devices have registered yet.</p> : null}
    {error ? <div className={styles.feedback}><p role="alert">{error}</p>{!devices.length ? <button type="button" onClick={() => { setLoading(true); setRevision(value => value + 1); }}>Retry</button> : null}</div> : null}
    {message ? <p role="status">{message}</p> : null}
  </section>;
}
