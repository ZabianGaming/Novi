// Load public modules through a native HTML module script. Vite must not transform
// these URLs into source imports: the same files also power the standalone player.
import * as core from "./offline-core.js";
import { syncOfflineProgress } from "./offline-sync.js";

window.noviOfflineModules = { core, syncOfflineProgress };
