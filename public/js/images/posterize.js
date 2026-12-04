import { brightness, editPixels } from './canvas.js';
import { blackAndWhite, nearestPaletteColor } from './palettes.js';

const bayer = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

// Each matrix starts two columns left of the current pixel.
const diffusionKernels = new Map([
  ['floydSteinberg', { divisor: 16, weights: [
    [0, 0, 0, 7, 0],
    [0, 3, 5, 1, 0],
  ] }],
  ['stucki', { divisor: 42, weights: [
    [0, 0, 0, 8, 4],
    [2, 4, 8, 4, 2],
    [1, 2, 4, 2, 1],
  ] }],
  ['atkinson', { divisor: 8, weights: [
    [0, 0, 0, 1, 1],
    [0, 1, 1, 1, 0],
    [0, 0, 1, 0, 0],
  ] }],
  ['sierra', { divisor: 32, weights: [
    [0, 0, 0, 5, 3],
    [2, 4, 5, 4, 2],
    [0, 2, 3, 2, 0],
  ] }],
]);

/** @param {number} value */
const clampChannel = value => Math.min(255, Math.max(0, value));

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{palette: string, levels: number, dithering: string, ditheringAmount?: number}} settings
 */
export function posterize(image, { palette, levels, dithering, ditheringAmount = 100 }) {
  if (palette === 'levels' && levels === 256) return image;

  const grayscale = palette === blackAndWhite;
  const intervals = palette === 'levels' ? levels - 1 : 0;
  const nearest = grayscale || intervals ? null : nearestPaletteColor(palette);
  const strength = ditheringAmount / 100;
  const ordered = strength > 0 && dithering === 'ordered';
  const diffusion = strength > 0 ? diffusionKernels.get(dithering) : undefined;
  /** @type {Map<number, number[]> | null} */
  const cache = nearest && !ordered && !diffusion ? new Map() : null;
  // Ordered dithering shifts values by up to half a quantization interval.
  // Named color palettes use a fixed interval because their spacing varies.
  const orderedInterval = (grayscale ? 255 : intervals ? 255 / intervals : 64) * strength;
  const { width, height } = image;
  const diffusionTaps = diffusion?.weights.flatMap((weights, rowOffset) =>
    weights.flatMap((weight, column) => weight ? [{ rowOffset, offset: (column - 2) * 3, weight }] : [])) ?? [];
  // Two padding pixels on each side absorb off-image error without wrapping.
  const errorRows = diffusion?.weights.map(() => new Float32Array((width + 4) * 3)) ?? [];
  const input = [0, 0, 0];
  const quantized = [0, 0, 0];

  return editPixels(image, pixels => {
    for (let row = 0; row < height; row++) {
      const errors = errorRows[0];
      for (let column = 0; column < width; column++) {
        const offset = (row * width + column) * 4;
        if (!pixels[offset + 3]) continue;

        const tone = grayscale ? brightness(pixels[offset], pixels[offset + 1], pixels[offset + 2]) : 0;
        const bias = ordered ? (0.5 - (bayer[row % 4][column % 4] + 0.5) / 16) * orderedInterval : 0;
        const errorOffset = (column + 2) * 3;
        for (let channel = 0; channel < 3; channel++) {
          const value = grayscale ? tone : pixels[offset + channel];
          input[channel] = clampChannel(value + bias + (errors ? errors[errorOffset + channel] : 0));
        }

        let match = quantized;
        if (grayscale) {
          quantized.fill(input[0] >= 127.5 ? 255 : 0);
        } else if (intervals) {
          for (let channel = 0; channel < 3; channel++) {
            quantized[channel] = Math.round(input[channel] * intervals / 255) * 255 / intervals;
          }
        } else if (nearest) {
          if (cache) {
            const key = (input[0] << 16) | (input[1] << 8) | input[2];
            const cached = cache.get(key);
            match = cached ?? nearest(input[0], input[1], input[2]);
            if (!cached && cache.size < 65536) cache.set(key, match);
          } else {
            match = nearest(input[0], input[1], input[2]);
          }
        }

        for (let channel = 0; channel < 3; channel++) {
          pixels[offset + channel] = match[channel];
          if (diffusion) {
            // Use the stored 8-bit color when propagating quantization error.
            const error = (input[channel] - pixels[offset + channel]) * strength / diffusion.divisor;
            const position = errorOffset + channel;
            for (const tap of diffusionTaps) {
              errorRows[tap.rowOffset][position + tap.offset] += error * tap.weight;
            }
          }
        }
      }
      if (errors) {
        errorRows.shift();
        errors.fill(0);
        errorRows.push(errors);
      }
    }
  });
}
