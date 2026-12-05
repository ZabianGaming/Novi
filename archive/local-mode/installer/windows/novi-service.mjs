import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const installRoot = process.env.NOVI_INSTALL_ROOT || import.meta.dirname;
const dataRoot = process.env.NOVI_DATA_ROOT || join(installRoot, "data");
const environmentFile = join(dataRoot, ".env");

if (existsSync(environmentFile)) process.loadEnvFile(environmentFile);

const node = join(installRoot, "runtime", "node.exe");
const appRoot = join(installRoot, "app");
const toolsRoot = join(installRoot, "tools");
const environment = {
  ...process.env,
  NODE_ENV: "production",
  HOST: process.env.HOST || "0.0.0.0",
  PORT: process.env.PORT || "3000",
  NOVI_APP_URL: process.env.NOVI_APP_URL || "http://127.0.0.1:3000",
  NOVI_MEDIA_WORKER_URL: process.env.NOVI_MEDIA_WORKER_URL || "http://127.0.0.1:3101",
  NOVI_LIBRARY_ROOT: process.env.NOVI_LIBRARY_ROOT || join(dataRoot, "library"),
  NOVI_FFMPEG_PATH: process.env.NOVI_FFMPEG_PATH || join(toolsRoot, "ffmpeg.exe"),
  NOVI_FFPROBE_PATH: process.env.NOVI_FFPROBE_PATH || join(toolsRoot, "ffprobe.exe"),
  PATH: `${toolsRoot};${process.env.PATH || ""}`,
};

let stopping = false;
const children = new Set();

function launch(label, entry) {
  const child = spawn(node, [entry], { cwd: dataRoot, env: environment, stdio: "inherit", windowsHide: true });
  children.add(child);
  child.once("error", (error) => {
    children.delete(child);
    process.stderr.write(`[${label}] could not start: ${error.message}\n`);
    if (!stopping) stop(1);
  });
  child.once("exit", (code, signal) => {
    children.delete(child);
    if (stopping) return;
    process.stderr.write(`[${label}] exited unexpectedly (${signal || code || "unknown"}).\n`);
    stop(code || 1);
  });
  return child;
}

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try { child.kill("SIGTERM"); } catch { /* The process already exited. */ }
  }
  const deadline = setTimeout(() => {
    for (const child of children) {
      try { child.kill("SIGKILL"); } catch { /* The process already exited. */ }
    }
    process.exit(exitCode);
  }, 5_000);
  deadline.unref();
  if (!children.size) process.exit(exitCode);
  Promise.all([...children].map((child) => new Promise((resolve) => child.once("exit", resolve)))).finally(() => process.exit(exitCode));
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
process.on("uncaughtException", (error) => { process.stderr.write(`${error.stack || error.message}\n`); stop(1); });
process.on("unhandledRejection", (error) => { process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`); stop(1); });

launch("web", join(appRoot, "windows-web.mjs"));
launch("media", join(appRoot, "services", "media-worker.mjs"));
