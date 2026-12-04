import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const [targetArgument, ...initialPackages] = process.argv.slice(2);
if (!targetArgument || !initialPackages.length) throw new Error("Usage: node copy-runtime-dependencies.mjs <target-node-modules> <package> [...package]");

const projectRoot = resolve(import.meta.dirname, "..");
const targetRoot = resolve(targetArgument);
const rootRequire = createRequire(join(projectRoot, "package.json"));
const copied = new Set();
const queue = initialPackages.map((name) => ({ name, resolver: rootRequire, optional: false }));

function packageJsonPath(name, resolver) {
  try { return resolver.resolve(`${name}/package.json`); } catch {
    for (const lookup of resolver.resolve.paths(name) || []) {
      const candidate = join(lookup, name, "package.json");
      if (existsSync(candidate)) return candidate;
    }
    try {
      let directory = dirname(resolver.resolve(name));
      while (directory !== dirname(directory)) {
        const candidate = join(directory, "package.json");
        if (existsSync(candidate) && JSON.parse(readFileSync(candidate, "utf8")).name === name) return candidate;
        directory = dirname(directory);
      }
    } catch { /* Report the missing package below. */ }
    return null;
  }
}

mkdirSync(targetRoot, { recursive: true });
while (queue.length) {
  const item = queue.shift();
  if (!item || copied.has(item.name)) continue;
  const manifestPath = packageJsonPath(item.name, item.resolver);
  if (!manifestPath) {
    if (item.optional) continue;
    throw new Error(`Could not resolve runtime dependency ${item.name}.`);
  }
  const realManifest = realpathSync(manifestPath);
  const packageRoot = dirname(realManifest);
  const manifest = JSON.parse(readFileSync(realManifest, "utf8"));
  const destination = join(targetRoot, item.name);
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(packageRoot, destination, { recursive: true, dereference: true });
  copied.add(item.name);
  const resolver = createRequire(realManifest);
  const optional = new Set(Object.keys(manifest.optionalDependencies || {}));
  const dependencies = { ...manifest.dependencies, ...manifest.optionalDependencies };
  for (const name of Object.keys(dependencies)) if (!copied.has(name)) queue.push({ name, resolver, optional: optional.has(name) });
}

process.stdout.write(`Copied ${copied.size} standalone runtime packages.\n`);
