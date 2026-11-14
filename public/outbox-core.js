// Shared by the viewing-history and watch-time outboxes. Plain JS: the service
// worker and offline pages load it directly.

/**
 * Post one owner's queued entries in batches of 10 and remove each acknowledged
 * entry, unless it changed while its request was in flight. Concurrent calls
 * for the same owner share one flush.
 */
export function createOutboxFlusher({ pending, endpoint }) {
  const running = new Map();
  return function flush(owner) {
    if (!owner) return Promise.resolve(false);
    if (running.has(owner)) return running.get(owner);
    const work = (async () => {
      let snapshot; try { snapshot = pending(owner); } catch { return false; }
      for (let offset = 0; offset < snapshot.length; offset += 10) {
        const entries = snapshot.slice(offset, offset + 10);
        try {
          const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ expectedUserId: owner, items: entries.map(entry => entry.item) }), keepalive: true, signal: AbortSignal.timeout(10000) });
          if (!response.ok) return false;
          // A save made while the request was in flight must survive its ack.
          for (const entry of entries) if (localStorage.getItem(entry.key) === entry.value) localStorage.removeItem(entry.key);
        } catch { return false; }
      }
      return true;
    })().finally(() => running.delete(owner));
    running.set(owner, work); return work;
  };
}
