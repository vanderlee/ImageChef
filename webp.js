import createEncoder from './vendor/webp/webp_enc.js';
import { defaultOptions } from './vendor/webp/meta.js';

let encoder;

export async function encodeWebP(image, quality) {
  encoder ??= createEncoder({ noInitialRun: true });
  const module = await encoder;
  const result = module.encode(image.data, image.width, image.height, { ...defaultOptions, quality });
  if (!result) throw new Error('WebP encoding failed.');
  return new Blob([result], { type: 'image/webp' });
}
