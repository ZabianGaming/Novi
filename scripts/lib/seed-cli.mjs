import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Parse `--database PATH [--apply]`; anything else is a usage error. */
export function parseSeedArguments(argv, usage) {
  const args = argv.slice(2);
  const at = args.indexOf("--database");
  if (at < 0 || !args[at + 1] || args.some((arg, i) => arg !== "--database" && arg !== "--apply" && args[i - 1] !== "--database")) throw new Error(usage);
  return { database: resolve(args[at + 1]), apply: args.includes("--apply") };
}

/** Run `main` only when the module is the entry script; print a safe message on failure. */
export function runMain(moduleUrl, main, failureMessage) {
  if (!process.argv[1] || moduleUrl !== pathToFileURL(resolve(process.argv[1])).href) return;
  main().catch((error) => { console.error(error instanceof Error ? error.message : failureMessage); process.exitCode = 1; });
}
