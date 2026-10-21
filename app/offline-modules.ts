type OfflineModules = {
  core: {
    queueProgress: (owner: string, item: unknown) => void;
    pendingSnapshot: (owner: string) => { items: Record<string, unknown>; storageKeys: string[] };
    acknowledgeProgress: (snapshot: { storageKeys: string[] }) => void;
  };
  syncOfflineProgress: () => Promise<{ synced?: number; pending?: boolean; historySynced?: boolean; watchTimeSynced?: boolean; history?: { userId: string; items: unknown[]; resumeStates?: unknown; readStartedAt?: number } }>;
};
declare global { interface Window { noviOfflineModules?: OfflineModules } }

let loading: Promise<OfflineModules> | undefined;
export function loadOfflineModules(): Promise<OfflineModules> {
  if (window.noviOfflineModules) return Promise.resolve(window.noviOfflineModules);
  if (loading) return loading;
  loading = new Promise<OfflineModules>((resolve, reject) => {
    const script = document.createElement("script");
    script.type = "module";
    script.src = "/offline-app.js";
    script.onload = () => {
      script.remove();
      if (window.noviOfflineModules) resolve(window.noviOfflineModules);
      else reject(new Error("Offline modules did not initialize."));
    };
    script.onerror = () => { script.remove(); reject(new Error("Offline modules could not load.")); };
    document.head.appendChild(script);
  }).catch((error) => { loading = undefined; throw error; });
  return loading;
}
