import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

// The desktop window loads one self-contained page. Its /api requests are
// same-origin and reach the local Saved versions service through the app.
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; "
  + "img-src https: data:; base-uri 'none'; form-action 'none'";

/** Builds the desktop page, including Novi's shared Saved versions components. */
export async function buildDesktopUi(root, outdir) {
  const shim = resolve(root, "Curator/desktop/frontend/settings-shim.module.css");
  const settings = `${sep}app${sep}settings${sep}`;
  const ui = await build({
    absWorkingDir: root, entryPoints: ["Curator/desktop/frontend/app.tsx"], bundle: true, write: false, outdir,
    platform: "browser", format: "iife", target: "edge110", jsx: "automatic", minify: true, legalComments: "inline",
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
    plugins: [{
      // Novi's settings page layout does not fit the desktop panel.
      name: "desktop-settings-layout",
      setup(context) {
        context.onResolve({ filter: /^\.\/settings\.module\.css$/ }, args => args.importer.includes(settings) ? { path: shim } : undefined);
      },
    }],
  });
  const script = ui.outputFiles.find(file => file.path.endsWith(".js"));
  const bundledStyles = ui.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  if (!script) throw new Error("The desktop interface script was not built.");
  const styles = await readFile(resolve(root, "Curator/desktop/frontend/theme.css"), "utf8") + "\n" + bundledStyles;
  return '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<meta http-equiv="Content-Security-Policy" content="${policy}">`
    + '<title>Novi Curation</title><style>' + styles.replace(/<\/style/gi, "<\\/style") + '</style></head><body><div id="root"></div><script>'
    + script.text.replace(/<\/script/gi, "<\\/script") + '</script></body></html>';
}
