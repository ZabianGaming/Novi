/** Derive the HEVC RFC 6381 identifier from the actual muxed init segment. */
export function hevcCodecFromInit(bytes: Uint8Array): string | null {
  if (bytes.length > 1_048_576) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 4; i + 27 <= bytes.length; i++) {
    if (bytes[i] !== 104 || bytes[i + 1] !== 118 || bytes[i + 2] !== 99 || bytes[i + 3] !== 67) continue;
    const size = view.getUint32(i - 4);
    if (size < 31 || i - 4 + size > bytes.length || bytes[i + 4] !== 1) continue;
    const config = bytes.subarray(i + 4, i - 4 + size);
    const profile = config[1];
    let compatibility = view.getUint32(i + 6), reversed = 0;
    for (let bit = 0; bit < 32; bit++) { reversed = (reversed * 2 + (compatibility & 1)) >>> 0; compatibility >>>= 1; }
    const constraints = [...config.subarray(6, 12)];
    while (constraints.length && constraints.at(-1) === 0) constraints.pop();
    return `hvc1.${["", "A", "B", "C"][profile >> 6]}${profile & 31}.${reversed.toString(16).toUpperCase()}.${profile & 32 ? "H" : "L"}${config[12]}${constraints.map(value => `.${value.toString(16).toUpperCase()}`).join("")}`;
  }
  return null;
}
