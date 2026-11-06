import assets from "virtual:novi-tv-assets";
import { createHash } from "node:crypto";

const tags = Object.fromEntries(Object.entries(assets).map(([name, [content]]) => [name, '"' + createHash("sha256").update(content).digest("hex") + '"']));
export async function GET(request: Request, context: { params: Promise<{ asset: string }> }) {
  const name = (await context.params).asset;
  const asset = Object.hasOwn(assets, name) ? assets[name] : undefined;
  if (!asset) return new Response(null, { status: 404 });
  const headers = { "content-type": asset[1], etag: tags[name],
    "cache-control": "public, max-age=0, must-revalidate", "x-content-type-options": "nosniff" };
  if (request.headers.get("if-none-match") === tags[name]) return new Response(null, { status: 304, headers });
  return new Response(asset[0], { headers });
}
