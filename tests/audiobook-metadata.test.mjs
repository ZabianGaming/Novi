import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("book detail uses a matching edition credit for an author's publishing name", async () => {
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/works/OL19748007W/editions.json")) return json({ entries: [{ title: "The Last Time I Lied", by_statement: "Riley Sager" }] });
    if (url.includes("/works/OL19748007W.json")) return json({ title: "The Last Time I Lied", authors: [{ author: { key: "/authors/OL6830404A" } }] });
    if (url.includes("/authors/OL6830404A.json")) return json({ name: "Todd Ritter", personal_name: "Riley Sager", alternate_names: ["Alan Finn", "Riley Sager"] });
    if (url.includes("/search.json")) return json({ docs: [{ key: "/works/OL19748007W", title: "The Last Time I Lied", author_name: ["Todd Ritter"], author_key: ["OL6830404A"], author_alternative_name: ["Alan Finn", "Riley Sager"] }] });
    throw new Error(`Unexpected request: ${url}`);
  };
  const { OpenLibraryClient } = await import(`../modules/audiobooks/metadata.ts?edition-credit=${Date.now()}`);
  const book = await new OpenLibraryClient().book("OL19748007W");
  assert.equal(book.authors[0].name, "Riley Sager");
  assert.deepEqual(book.authors[0].aliases, ["Todd Ritter", "Alan Finn"]);
});

test("search results remove duplicate author rows", async () => {
  globalThis.fetch = async () => json({ docs: [{ key: "/works/OL1W", title: "Example", author_name: ["Daniel Kahneman", "Daniel Kahneman"], author_key: ["OL1A", "OL2A"] }] });
  const { OpenLibraryClient } = await import(`../modules/audiobooks/metadata.ts?dedupe=${Date.now()}`);
  const books = await new OpenLibraryClient().search("example");
  assert.deepEqual(books[0].authors, [{ id: "OL1A", name: "Daniel Kahneman" }]);
});

function json(value) { return new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } }); }
