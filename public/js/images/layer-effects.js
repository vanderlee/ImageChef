import { context, editPixels, readPixels, renderBlur, rgb, validateCanvasSize } from './canvas.js';
import { spreadAlpha } from './alpha-mask.js';

// Four standard deviations include the visible tail even for an opaque mask.
/** @param {number} radius */
const blurMargin = radius => 4 * radius;

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{color: string, opacity: number, offsetX: number, offsetY: number, blur: number, expand: boolean, spread?: number}} settings
 */
function outsideEffect(image, { color, opacity, offsetX, offsetY, blur, expand, spread = 0 }) {
  if (opacity === 0) return image;

  const margin = expand ? blurMargin(blur) + spread : 0;
  const left = expand ? Math.max(0, margin - offsetX) : 0;
  const top = expand ? Math.max(0, margin - offsetY) : 0;
  const width = image.width + left + (expand ? Math.max(0, margin + offsetX) : 0);
  const height = image.height + top + (expand ? Math.max(0, margin + offsetY) : 0);
  validateCanvasSize(width, height);
  const mask = spread ? spreadAlpha(image, spread) : image;
  const result = renderBlur(mask, width, height, blur, left + offsetX - spread, top + offsetY - spread);

  const drawing = context(result);
  drawing.globalCompositeOperation = 'source-in';
  drawing.globalAlpha = opacity / 100;
  drawing.fillStyle = color;
  drawing.fillRect(0, 0, width, height);

  drawing.globalAlpha = 1;
  drawing.globalCompositeOperation = 'source-over';
  drawing.drawImage(image, left, top);
  return result;
}

/**
 * @param {Uint8ClampedArray} pixels
 * @param {number} index
 * @param {number[]} color
 * @param {number} amount
 */
function blendColor(pixels, index, color, amount) {
  for (let channel = 0; channel < 3; channel++) {
    pixels[index + channel] += (color[channel] - pixels[index + channel]) * amount;
  }
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{color: string, opacity: number, offsetX: number, offsetY: number, blur: number}} settings
 */
function insideEffect(image, { color, opacity, offsetX, offsetY, blur }) {
  if (!opacity || (!blur && !offsetX && !offsetY)) return image;

  const mask = readPixels(renderBlur(image, image.width, image.height, blur, offsetX, offsetY)).data;
  const tint = rgb(color);
  return editPixels(image, pixels => {
    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3];
      if (alpha <= mask[index + 3]) continue;
      blendColor(pixels, index, tint, (alpha - mask[index + 3]) * opacity / 25500);
    }
  });
}

export const layerEffects = {
  dropShadow: outsideEffect,
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{color: string, opacity: number}} settings
   */
  colorOverlay(image, { color, opacity }) {
    if (!opacity) return image;

    const tint = rgb(color);
    return editPixels(image, pixels => {
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3]) blendColor(pixels, index, tint, opacity / 100);
      }
    });
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{color: string, opacity: number, radius: number}} settings
   */
  outerGlow(image, { color, opacity, radius }) {
    if (!radius) return image;
    return outsideEffect(image, { color, opacity, offsetX: 0, offsetY: 0, blur: radius, expand: true });
  },
  innerShadow: insideEffect,
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{color: string, opacity: number, radius: number}} settings
   */
  innerGlow(image, { color, opacity, radius }) {
    return insideEffect(image, { color, opacity, offsetX: 0, offsetY: 0, blur: radius });
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{startColor: string, endColor: string, angle: number, opacity: number}} settings
   */
  gradientOverlay(image, { startColor, endColor, angle, opacity }) {
    if (!opacity) return image;

    const start = rgb(startColor);
    const end = rgb(endColor);
    const radians = angle * Math.PI / 180;
    const horizontal = Math.cos(radians);
    const vertical = Math.sin(radians);
    const { width, height } = image;
    const span = Math.abs(horizontal) * (width - 1) + Math.abs(vertical) * (height - 1);
    return editPixels(image, pixels => {
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const index = (row * width + column) * 4;
          if (!pixels[index + 3]) continue;
          const projection = horizontal * (column - (width - 1) / 2)
            + vertical * (row - (height - 1) / 2);
          const position = span > 1e-10 ? 0.5 + projection / span : 0.5;
          for (let channel = 0; channel < 3; channel++) {
            const tint = start[channel] + (end[channel] - start[channel]) * position;
            pixels[index + channel] += (tint - pixels[index + channel]) * opacity / 100;
          }
        }
      }
    });
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{style: string, size: number, angle: number, opacity: number, highlight: string, shadow: string}} settings
   */
  bevelEmboss(image, { style, size, angle, opacity, highlight, shadow }) {
    if (!opacity) return image;

    const radians = angle * Math.PI / 180;
    const offsetX = Math.round(size * Math.cos(radians));
    const offsetY = Math.round(size * Math.sin(radians));
    const blur = Math.max(1, size / 2);
    const { width, height } = image;
    const towardLight = readPixels(renderBlur(image, width, height, blur, offsetX, offsetY)).data;
    const awayFromLight = readPixels(renderBlur(image, width, height, blur, -offsetX, -offsetY)).data;
    const lightColor = rgb(highlight);
    const darkColor = rgb(shadow);
    const direction = style === 'Raised' ? 1 : -1;

    return editPixels(image, pixels => {
      for (let index = 0; index < pixels.length; index += 4) {
        if (!pixels[index + 3]) continue;
        const light = (towardLight[index + 3] - awayFromLight[index + 3]) * direction;
        blendColor(pixels, index, light >= 0 ? lightColor : darkColor, Math.abs(light) * opacity / 25500);
      }
    });
  },
};

/**
 * @param {string} type
 * @param {{opacity?: number, expand?: boolean, offsetX?: number, offsetY?: number, blur?: number, spread?: number, radius?: number}} settings
 */
export function effectFraming(type, settings) {
  if (!settings.opacity) return null;
  if (type === 'dropShadow' && settings.expand && (settings.offsetX || settings.offsetY || settings.blur || settings.spread)) {
    const { offsetX, offsetY, blur, spread } = settings;
    return spread ? { offsetX, offsetY, blur, spread } : { offsetX, offsetY, blur };
  }
  if (type === 'outerGlow' && settings.radius) return { radius: settings.radius };
  return null;
}
