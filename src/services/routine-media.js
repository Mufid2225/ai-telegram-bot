import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from 'canvas';

export async function routineSticker(kind) {
  if (!['open', 'close'].includes(kind)) throw new Error('Jenis sticker tidak valid.');
  const original = await readFile(new URL(`../../local-assets/${kind}_sticker.png`, import.meta.url));
  const image = await loadImage(original);
  const scale = 512 / Math.max(image.width, image.height);
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return { bytes: canvas.toBuffer('image/png'), hash: createHash('sha256').update(original).digest('hex') };
}
