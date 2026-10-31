export function streamFixture(video = 0x1b, audio = 0x0f) {
  const packet = (pid, section) => {
    const bytes = new Uint8Array(188).fill(0xff);
    bytes.set([0x47, 0x40 | (pid >> 8), pid & 255, 0x10, 0, ...section]);
    return bytes;
  };
  const pat = packet(0, [0,0xb0,13,0,1,0xc1,0,0,0,1,0xe1,0,0,0,0,0]);
  const pmt = packet(256, [2,0xb0,23,0,1,0xc1,0,0,0xe1,1,0xf0,0,video,0xe1,1,0xf0,0,audio,0xe1,2,0xf0,0,0,0,0,0]);
  return new Uint8Array([...pat, ...pmt]);
}
