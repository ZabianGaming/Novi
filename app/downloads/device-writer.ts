export async function createDeviceWriter(handle: FileSystemFileHandle) {
  if (typeof handle.createWritable === "function") return handle.createWritable();
  // Older iPhone Safari exposes OPFS synchronous writes only inside a dedicated worker.
  const worker = new Worker(new URL("./file-writer-worker.ts", import.meta.url), { type: "module" });
  let sequence = 0;
  const pending = new Map<number, { resolve: () => void; reject: (reason: Error) => void }>();
  worker.onmessage = (event: MessageEvent<{ id: number; error?: string }>) => {
    const entry = pending.get(event.data.id); if (!entry) return; pending.delete(event.data.id);
    if (event.data.error) entry.reject(new Error(event.data.error)); else entry.resolve();
  };
  worker.onerror = () => { for (const entry of pending.values()) entry.reject(new Error("Browser file storage could not be opened. Use Download in browser.")); pending.clear(); worker.terminate(); };
  function send(command: string, data?: unknown) { const id = ++sequence; return new Promise<void>((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ id, command, data }); }); }
  try { await send("open", handle); } catch (error) { worker.terminate(); throw error; }
  return {
    write: (bytes: Uint8Array) => send("write", bytes),
    close: async () => { try { await send("close"); } finally { worker.terminate(); } },
    abort: async () => { try { await send("abort"); } finally { worker.terminate(); } },
  };
}
