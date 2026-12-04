import { brightness, context, editPixels, readPixels, renderBlur, rgb } from './canvas.js';
import { posterize } from './posterize.js';

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const hueChannelOffsets = [0, 8, 4];

/**
 * @param {import('./canvas.js').Surface} image
 * @param {(value: number) => number} map
 */
function mapChannels(image, map) {
  const lookup = Uint8ClampedArray.from({ length: 256 }, (_, value) => map(value));
  return editPixels(image, pixels => {
    for (let index = 0; index < pixels.length; index += 4) {
      for (let channel = 0; channel < 3; channel++) {
        pixels[index + channel] = lookup[pixels[index + channel]];
      }
    }
  });
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{hue: number, saturation: number}} settings
 */
function hueSaturation(image, { hue, saturation }) {
  if (!hue && !saturation) return image;

  return editPixels(image, pixels => {
    for (let index = 0; index < pixels.length; index += 4) {
      const red = pixels[index];
      const green = pixels[index + 1];
      const blue = pixels[index + 2];
      const high = Math.max(red, green, blue);
      const low = Math.min(red, green, blue);
      const chroma = high - low;
      if (!chroma || !pixels[index + 3]) continue;

      const lightness = (high + low) / 2;
      const sector = high === red ? (green - blue) / chroma
        : high === green ? 2 + (blue - red) / chroma : 4 + (red - green) / chroma;
      const shifted = (sector + hue / 60 + 12) % 6;
      const maxChroma = 255 - Math.abs(2 * lightness - 255);
      const adjusted = Math.min(maxChroma, chroma * (1 + saturation / 100));
      for (let channel = 0; channel < 3; channel++) {
        const position = (shifted * 2 + hueChannelOffsets[channel]) % 12;
        const weight = clamp(Math.min(position - 3, 9 - position), -1, 1);
        pixels[index + channel] = lightness - adjusted / 2 * weight;
      }
    }
  });
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{scale: number, ratio: number}} settings
 */
function pixelize(image, { scale, ratio }) {
  const { width, height } = image;
  const blockWidth = Math.max(1, Math.round(scale * ratio / 100));
  if (blockWidth === 1 && scale === 1) return image;

  return editPixels(image, pixels => {
    for (let top = 0; top < height; top += scale) {
      const bottom = Math.min(top + scale, height);
      for (let left = 0; left < width; left += blockWidth) {
        const right = Math.min(left + blockWidth, width);
        let red = 0, green = 0, blue = 0, alpha = 0;
        for (let row = top; row < bottom; row++) {
          for (let column = left; column < right; column++) {
            const index = (row * width + column) * 4;
            const coverage = pixels[index + 3];
            red += pixels[index] * coverage;
            green += pixels[index + 1] * coverage;
            blue += pixels[index + 2] * coverage;
            alpha += coverage;
          }
        }
        if (!alpha) continue;

        const blockAlpha = alpha / ((bottom - top) * (right - left));
        const blockRed = red / alpha;
        const blockGreen = green / alpha;
        const blockBlue = blue / alpha;
        for (let row = top; row < bottom; row++) {
          for (let column = left; column < right; column++) {
            const index = (row * width + column) * 4;
            pixels[index] = blockRed;
            pixels[index + 1] = blockGreen;
            pixels[index + 2] = blockBlue;
            pixels[index + 3] = blockAlpha;
          }
        }
      }
    }
  });
}

export const adjustments = {
  hueSaturation,
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{brightness: number, amount: number}} settings
   */
  contrast(image, { brightness, amount }) {
    if (!brightness && !amount) return image;

    const midpoint = 128;
    const factor = 1 + amount / 100;
    const brightnessTarget = brightness > 0 ? 255 : 0;
    const brightnessWeight = Math.abs(brightness) / 100;
    return mapChannels(image, value => {
      const contrasted = clamp(midpoint + (value - midpoint) * factor, 0, 255);
      return contrasted + (brightnessTarget - contrasted) * brightnessWeight;
    });
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{black: number, white: number, gamma: number}} settings
   */
  levels(image, { black, white, gamma }) {
    if (white <= black) throw new Error('White point must be higher than black point.');
    if (black === 0 && white === 255 && gamma === 100) return image;

    return mapChannels(image, value => 255 * clamp((value - black) / (white - black), 0, 1) ** (100 / gamma));
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{dark: string, light: string}} settings
   */
  gradientMap(image, { dark, light }) {
    const shadows = rgb(dark);
    const highlights = rgb(light);
    return editPixels(image, pixels => {
      for (let index = 0; index < pixels.length; index += 4) {
        const position = brightness(pixels[index], pixels[index + 1], pixels[index + 2]) / 255;
        for (let channel = 0; channel < 3; channel++) {
          pixels[index + channel] = shadows[channel] + (highlights[channel] - shadows[channel]) * position;
        }
      }
    });
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{cutoff: number}} settings
   */
  threshold(image, { cutoff }) {
    return editPixels(image, pixels => {
      for (let index = 0; index < pixels.length; index += 4) {
        const tone = brightness(pixels[index], pixels[index + 1], pixels[index + 2]) >= cutoff ? 255 : 0;
        pixels[index] = pixels[index + 1] = pixels[index + 2] = tone;
      }
    });
  },
  posterize,
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{radius: number}} settings
   */
  gaussianBlur(image, { radius }) {
    return radius ? renderBlur(image, image.width, image.height, radius) : image;
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{radius: number}} settings
   */
  featherAlpha(image, { radius }) {
    if (!radius) return image;

    const result = renderBlur(image, image.width, image.height, radius);
    const feathered = readPixels(result);
    const original = readPixels(image).data;
    for (let index = 0; index < original.length; index += 4) {
      if (!original[index + 3]) continue;
      feathered.data[index] = original[index];
      feathered.data[index + 1] = original[index + 1];
      feathered.data[index + 2] = original[index + 2];
    }
    context(result).putImageData(feathered, 0, 0);
    return result;
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{radius: number, amount: number, threshold: number}} settings
   */
  unsharpMask(image, { radius, amount, threshold }) {
    if (!radius || !amount) return image;

    const blurred = readPixels(renderBlur(image, image.width, image.height, radius)).data;
    return editPixels(image, pixels => {
      for (let index = 0; index < pixels.length; index += 4) {
        if (!pixels[index + 3] || !blurred[index + 3]) continue;
        for (let channel = 0; channel < 3; channel++) {
          const offset = index + channel;
          const detail = pixels[offset] - blurred[offset];
          if (Math.abs(detail) >= threshold) pixels[offset] += detail * amount / 100;
        }
      }
    });
  },
  pixelize,
};
