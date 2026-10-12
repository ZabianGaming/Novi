/** v1 info hashes from magnets or the exact bencoded info bytes. */
export function magnetInfoHash(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "magnet:") return null;
    for (const xt of url.searchParams.getAll("xt")) {
      const hash = /^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.exec(xt)?.[1];
      if (!hash) continue;
      if (hash.length === 40) return hash.toLowerCase();
      let bits = 0, accumulator = 0; const bytes: number[] = [];
      for (const character of hash.toUpperCase()) {
        accumulator = (accumulator << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(character); bits += 5;
        if (bits >= 8) { bits -= 8; bytes.push((accumulator >>> bits) & 255); accumulator &= (1 << bits) - 1; }
      }
      return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  } catch { /* Not a valid magnet. */ }
  return null;
}

export async function torrentInfoHash(bytes: Uint8Array): Promise<string | null> {
  if (!bytes.length || bytes.length > 10_000_000 || bytes[0] !== 100) return null;
  let position = 1; let info: Uint8Array | null = null;
  const readString = () => {
    const start = position;
    while (bytes[position] >= 48 && bytes[position] <= 57) position++;
    if (position === start || bytes[position++] !== 58 || position - start > 10) throw new Error("Invalid string.");
    const length = Number(new TextDecoder().decode(bytes.subarray(start, position - 1)));
    if (!Number.isSafeInteger(length) || position + length > bytes.length) throw new Error("Truncated string.");
    const value = bytes.subarray(position, position + length); position += length; return value;
  };
  const skip = (depth = 0): void => {
    if (depth > 64 || position >= bytes.length) throw new Error("Invalid torrent.");
    const token = bytes[position];
    if (token >= 48 && token <= 57) { readString(); return; }
    if (token === 105) {
      const start = ++position; while (position < bytes.length && bytes[position] !== 101) position++;
      if (position === bytes.length || !/^-?(?:0|[1-9]\d*)$/.test(new TextDecoder().decode(bytes.subarray(start, position)))) throw new Error("Invalid integer.");
      position++; return;
    }
    if (token !== 100 && token !== 108) throw new Error("Invalid value.");
    position++;
    while (bytes[position] !== 101) { if (token === 100) readString(); skip(depth + 1); }
    position++;
  };
  try {
    while (bytes[position] !== 101) {
      const key = new TextDecoder().decode(readString()); const start = position;
      skip();
      if (key === "info") { if (info || bytes[start] !== 100) return null; info = bytes.slice(start, position); }
    }
    if (++position !== bytes.length || !info) return null;
    const digest = await crypto.subtle.digest("SHA-1", info as Uint8Array<ArrayBuffer>);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}
