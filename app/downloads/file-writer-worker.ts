export {};
interface SyncAccess { write(data: Uint8Array, options: { at: number }): number; truncate(size: number): void; flush(): void; close(): void }
const scope = self as unknown as { onmessage: ((event: MessageEvent) => void) | null; postMessage(value: unknown): void };
let handle: SyncAccess | null = null; let offset = 0;
scope.onmessage = async (event: MessageEvent<{ id: number; command: string; data?: unknown }>) => {
  const { id, command, data } = event.data;
  try {
    if (command === "open") { handle = await (data as { createSyncAccessHandle(): Promise<SyncAccess> }).createSyncAccessHandle(); handle.truncate(0); offset = 0; }
    else if (command === "write" && handle) {
      const bytes = data as Uint8Array; let written = 0;
      while (written < bytes.byteLength) { const amount = handle.write(bytes.subarray(written), { at: offset }); if (!amount) throw new Error(); written += amount; offset += amount; }
    } else if (command === "close" && handle) { handle.flush(); handle.close(); handle = null; }
    else if (command === "abort" && handle) { handle.truncate(0); handle.close(); handle = null; }
    else throw new Error();
    scope.postMessage({ id });
  } catch { scope.postMessage({ id, error: "Browser storage could not finish writing the file. Free space or use Download in browser." }); }
};
