import { ARTWORK_LIMITS, fitWithin } from "./my-content-model";

const MAX_BYTES = 1_048_576;

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Shrinks a chosen image to its slot (never enlarging) and re-encodes it as
 * WebP, or JPEG where the browser cannot encode WebP, staying under 1 MB.
 */
export async function prepareArtwork(file: File, kind: "poster" | "wallpaper"): Promise<Blob> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("That file isn't an image this browser can read."); }
  const [maxWidth, maxHeight] = ARTWORK_LIMITS[kind];
  const size = fitWithin(bitmap.width, bitmap.height, maxWidth, maxHeight);
  const canvas = document.createElement("canvas");
  canvas.width = size.width; canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't prepare images.");
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  let webp = 0.82, jpeg = 0.85;
  for (let attempt = 0; attempt < 3; attempt++) {
    let blob = await encode(canvas, "image/webp", webp);
    if (!blob || blob.type !== "image/webp") blob = await encode(canvas, "image/jpeg", jpeg);
    if (blob && blob.size <= MAX_BYTES) return blob;
    webp -= 0.15; jpeg -= 0.15;
  }
  throw new Error("That image is too detailed to fit in 1 MB. Try a smaller one.");
}
