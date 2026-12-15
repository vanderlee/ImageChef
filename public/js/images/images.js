import { canvas, context, readPixels, rgb } from './canvas.js';
import { layerEffects, effectFraming } from './layer-effects.js';
import { adjustments } from './adjustments.js';
import { paperToTransparency } from './paper.js';
import { morphAlpha } from './alpha-mask.js';

export { canvas };

/**
 * @typedef {import('./canvas.js').Surface} Surface
 * @typedef {import('../recipes/recipes.js').RecipeStep} RecipeStep
 * @typedef {import('../recipes/recipes.js').ExportSettings} ExportSettings
 * @typedef {{x: number, y: number}} Point
 * @typedef {{tool: string, points: Point[]}} SelectionShape
 * @typedef {{shapes: SelectionShape[], skipped: boolean, key: string}} Selection
 * @typedef {{image: Surface, part: number | null}} SurfacePart
 * @typedef {{type: string, message: string, part: number | null}} ImageIssue
 */

/**
 * @param {Blob} file
 * @param {(file: Blob) => Promise<ImageBitmap>} [recoverBitmap]
 */
export async function decode(file, recoverBitmap) {
  const nativeBitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(file).catch(() => null) : null;
  const bitmap = nativeBitmap ?? await recoverBitmap?.(file);
  if (bitmap) {
    try {
      const result = canvas(bitmap.width, bitmap.height);
      context(result).drawImage(bitmap, 0, 0);
      return result;
    } finally {
      bitmap.close();
    }
  }
  return decodeWithImageElement(file);
}

/** @param {Blob} file */
export async function decodeWithImageElement(file) {
  if (typeof Image === 'undefined') throw new Error('This image could not be decoded.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('This image could not be decoded.'));
      image.src = url;
    });
    const result = canvas(image.naturalWidth, image.naturalHeight);
    context(result).drawImage(image, 0, 0);
    return result;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** @param {Blob} file */
export async function isAnimated(file) {
  let bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  /**
   * @param {number} offset
   * @param {string} value
   */
  const tag = (offset, value) => [...value].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
  if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
    return tag(12, 'VP8X') && Boolean(bytes[20] & 2);
  }
  if (tag(1, 'PNG')) {
    for (let offset = 8; offset + 12 <= file.size;) {
      bytes = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer());
      if (tag(4, 'acTL')) return true;
      if (tag(4, 'IDAT')) break;
      offset += new DataView(bytes.buffer).getUint32(0) + 12;
    }
  }
  if (tag(0, 'GIF') && bytes.length >= 13) {
    bytes = new Uint8Array(await file.arrayBuffer());
    let offset = 13 + (bytes[10] & 128 ? 3 * (2 << (bytes[10] & 7)) : 0);
    let frames = 0;
    while (offset < bytes.length) {
      const block = bytes[offset++];
      if (block === 0x2c) {
        if (offset + 9 >= bytes.length) break;
        if (++frames === 2) return true;
        const flags = bytes[offset + 8];
        offset += 10 + (flags & 128 ? 3 * (2 << (flags & 7)) : 0);
      } else if (block === 0x21) {
        offset++;
      } else {
        break;
      }
      while (offset < bytes.length) {
        const size = bytes[offset++];
        if (!size) break;
        offset += size;
      }
    }
  }
  return false;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {number} left
 * @param {number} top
 * @param {number} width
 * @param {number} height
 */
function crop(image, left, top, width, height) {
  const result = canvas(width, height);
  context(result).drawImage(image, left, top, width, height, 0, 0, width, height);
  return result;
}

/**
 * @param {Uint8ClampedArray} pixels
 * @param {number} offset
 * @param {number} red
 * @param {number} green
 * @param {number} blue
 * @param {number} alpha
 */
function matchesColor(pixels, offset, red, green, blue, alpha) {
  return pixels[offset + 3] === alpha
    && (alpha === 0 || (pixels[offset] === red && pixels[offset + 1] === green && pixels[offset + 2] === blue));
}

/**
 * @param {number} width
 * @param {number} height
 * @param {(offset: number) => boolean} matches
 */
function hasConsistentBorder(width, height, matches) {
  for (let column = 0; column < width; column++) {
    if (!matches(column * 4) || !matches(((height - 1) * width + column) * 4)) return false;
  }
  for (let row = 1; row < height - 1; row++) {
    if (!matches(row * width * 4) || !matches(((row + 1) * width - 1) * 4)) return false;
  }
  return true;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{mode: string, color: string, threshold?: number}} settings
 * @param {(message: string) => void} reportIssue
 */
function trim(image, { mode, color, threshold }, reportIssue) {
  const { width, height } = image;
  const pixels = context(image).getImageData(0, 0, width, height).data;
  const alphaLimit = (threshold ?? 0) * 255 / 100;
  /** @param {number} offset */
  let matches = offset => pixels[offset + 3] <= alphaLimit;
  if (mode === 'color') {
    const rgb = Number.parseInt(color.slice(1), 16);
    matches = offset => matchesColor(pixels, offset, rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255);
  }
  if (mode === 'auto') {
    const [red, green, blue, alpha] = pixels;
    matches = offset => matchesColor(pixels, offset, red, green, blue, alpha);
    if (!hasConsistentBorder(width, height, matches)) {
      reportIssue('The outer border contains mixed pixels.');
      return image;
    }
  }

  let left = width, right = -1, top = height, bottom = -1;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      if (matches((row * width + column) * 4)) continue;
      left = Math.min(left, column);
      right = Math.max(right, column);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
    }
  }
  if (right < left) {
    reportIssue('The entire image matches the trim background.');
    return image;
  }
  if (left === 0 && top === 0 && right === width - 1 && bottom === height - 1) return image;
  return crop(image, left, top, right - left + 1, bottom - top + 1);
}

/**
 * @param {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} drawing
 * @param {SelectionShape} shape
 */
export function shapePath(drawing, shape) {
  drawing.beginPath();
  if (shape.tool === 'rectangle') {
    const [start, end] = shape.points;
    drawing.rect(start.x, start.y, end.x - start.x, end.y - start.y);
    return;
  }
  drawing.moveTo(shape.points[0].x, shape.points[0].y);
  for (const point of shape.points.slice(1)) drawing.lineTo(point.x, point.y);
  drawing.closePath();
}

/**
 * @param {Point[]} points
 * @param {number} width
 * @param {number} height
 */
export function polygonHasArea(points, width, height) {
  // Clip against the image edges before testing for collinearity. A bounding box
  // alone can overlap the image even when the entire polygon misses a corner.
  const edges = /** @type {['x' | 'y', number, number][]} */ ([['x', 0, 1], ['x', width, -1], ['y', 0, 1], ['y', height, -1]]);
  for (const [axis, edge, direction] of edges) {
    if (points.length < 3) return false;
    const clipped = [];
    let previous = points[points.length - 1];
    for (const point of points) {
      const inside = (point[axis] - edge) * direction >= 0;
      const previousInside = (previous[axis] - edge) * direction >= 0;
      if (inside !== previousInside) {
        const ratio = (edge - previous[axis]) / (point[axis] - previous[axis]);
        clipped.push({
          x: previous.x + ratio * (point.x - previous.x),
          y: previous.y + ratio * (point.y - previous.y),
          [axis]: edge,
        });
      }
      if (inside) clipped.push(point);
      previous = point;
    }
    points = clipped;
  }
  if (points.length < 3) return false;
  const [origin] = points;
  const end = points.find(point => point.x !== origin.x || point.y !== origin.y);
  if (!end) return false;
  const dx = end.x - origin.x;
  const dy = end.y - origin.y;
  return points.some(point => Math.abs(dx * (point.y - origin.y) - dy * (point.x - origin.x)) > 1e-8);
}

const previewBudgetMessage = 'Part exceeds the combined preview pixel budget. Export can still process it.';

/**
 * @param {import('./canvas.js').Surface} image
 * @param {SelectionShape} shape
 * @param {number} availablePixels
 */
function extract(image, shape, availablePixels) {
  if (shape.tool !== 'rectangle' && !polygonHasArea(shape.points, image.width, image.height)) {
    throw new Error('The selection has no area inside the image.');
  }
  const bounds = shape.points.reduce((range, point) => ({
    left: Math.min(range.left, point.x), top: Math.min(range.top, point.y),
    right: Math.max(range.right, point.x), bottom: Math.max(range.bottom, point.y),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  const left = Math.max(0, Math.floor(bounds.left));
  const top = Math.max(0, Math.floor(bounds.top));
  const width = Math.min(image.width, Math.ceil(bounds.right)) - left;
  const height = Math.min(image.height, Math.ceil(bounds.bottom)) - top;
  if (width < 1 || height < 1) return null;
  if (width * height > availablePixels) throw new Error(previewBudgetMessage);

  const result = canvas(width, height);
  const drawing = context(result);
  drawing.save();
  drawing.translate(-left, -top);
  shapePath(drawing, shape);
  drawing.clip();
  drawing.drawImage(image, 0, 0);
  drawing.restore();
  return result;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{thickness: number, color?: string, placement?: string}} settings
 */
function contour(image, { thickness, color = '#000000', placement = 'outside' }) {
  const radius = Math.round(Math.min(image.width, image.height) * thickness / 100);
  if (!radius) return image;

  const inside = placement === 'inside' ? radius : placement === 'centered' ? Math.floor(radius / 2) : 0;
  const outside = placement === 'outside' ? radius : placement === 'centered' ? Math.ceil(radius / 2) : 0;
  const result = canvas(image.width + 2 * outside, image.height + 2 * outside);
  const { width, height } = result;
  const pixels = readPixels(image);
  const drawing = context(result);
  const [red, green, blue] = rgb(color);
  if (outside) {
    const distance = new Uint16Array(width * height).fill(65535);
    for (let row = 0; row < image.height; row++) {
      for (let column = 0; column < image.width; column++) {
        if (pixels.data[(row * image.width + column) * 4 + 3] > 2) {
          distance[(row + outside) * width + column + outside] = 0;
        }
      }
    }
    propagateDistance(distance, width, height);
    const outline = drawing.createImageData(width, height);
    for (let index = 0; index < distance.length; index++) {
      if (distance[index] > outside * 3) continue;
      const offset = index * 4;
      outline.data[offset] = red;
      outline.data[offset + 1] = green;
      outline.data[offset + 2] = blue;
      outline.data[offset + 3] = 255;
    }
    drawing.putImageData(outline, 0, 0);
  }

  if (!inside) {
    drawing.drawImage(image, outside, outside);
    return result;
  }

  const insideDistance = new Uint16Array(image.width * image.height).fill(65535);
  for (let row = 0; row < image.height; row++) {
    for (let column = 0; column < image.width; column++) {
      const index = row * image.width + column;
      if (pixels.data[index * 4 + 3] <= 2) insideDistance[index] = 0;
      else if (row === 0 || column === 0 || row === image.height - 1 || column === image.width - 1) {
        insideDistance[index] = 3;
      }
    }
  }
  propagateDistance(insideDistance, image.width, image.height);
  for (let index = 0; index < insideDistance.length; index++) {
    if (!insideDistance[index] || insideDistance[index] > inside * 3) continue;
    const offset = index * 4;
    pixels.data[offset] = red;
    pixels.data[offset + 1] = green;
    pixels.data[offset + 2] = blue;
  }
  if (!outside) {
    drawing.putImageData(pixels, 0, 0);
  } else {
    const foreground = canvas(image.width, image.height);
    context(foreground).putImageData(pixels, 0, 0);
    drawing.drawImage(foreground, outside, outside);
  }
  return result;
}

/**
 * @param {Uint16Array} distance
 * @param {number} width
 * @param {number} height
 */
function propagateDistance(distance, width, height) {
  // Two-pass chamfer distance with axial cost 3 and diagonal cost 4.
  for (const direction of [1, -1]) {
    for (let row = direction === 1 ? 0 : height - 1; row >= 0 && row < height; row += direction) {
      for (let column = direction === 1 ? 0 : width - 1; column >= 0 && column < width; column += direction) {
        const index = row * width + column;
        const previousColumn = column - direction;
        const previousRow = index - direction * width;
        if (previousColumn >= 0 && previousColumn < width) {
          distance[index] = Math.min(distance[index], distance[index - direction] + 3);
        }
        if (previousRow < 0 || previousRow >= distance.length) continue;
        distance[index] = Math.min(distance[index], distance[previousRow] + 3);
        if (column > 0) distance[index] = Math.min(distance[index], distance[previousRow - 1] + 4);
        if (column + 1 < width) distance[index] = Math.min(distance[index], distance[previousRow + 1] + 4);
      }
    }
  }
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {string} color
 */
export function background(image, color) {
  const result = canvas(image.width, image.height);
  const drawing = context(result);
  drawing.fillStyle = color;
  drawing.fillRect(0, 0, result.width, result.height);
  drawing.drawImage(image, 0, 0);
  return result;
}

const transforms = {
  ...layerEffects,
  ...adjustments,
  paperToTransparency,
  morphAlpha,
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{units: string, percentage: number, heightPercentage: number, width: number, height: number, mode: string, limitOutputSize: boolean, pixelArt: boolean}} settings
   */
  resize(image, settings) {
    const usesPercentage = settings.units === 'percentage';
    const widthScale = usesPercentage ? settings.percentage / 100 : settings.width / image.width;
    const heightScale = usesPercentage ? settings.heightPercentage / 100 : settings.height / image.height;
    const targetWidth = usesPercentage ? Math.max(1, Math.round(image.width * widthScale)) : settings.width;
    const targetHeight = usesPercentage ? Math.max(1, Math.round(image.height * heightScale)) : settings.height;
    const capsFit = usesPercentage && settings.mode === 'fit' && settings.limitOutputSize;
    const scale = capsFit
      ? Math.min(widthScale, heightScale, settings.width / image.width, settings.height / image.height)
      : Math.min(widthScale, heightScale);
    const stretch = settings.mode === 'stretch';
    const width = stretch ? targetWidth : Math.min(targetWidth, Math.max(1, Math.round(image.width * scale)));
    const height = stretch ? targetHeight : Math.min(targetHeight, Math.max(1, Math.round(image.height * scale)));
    const contain = settings.mode === 'contain';
    const result = canvas(contain ? targetWidth : width, contain ? targetHeight : height);
    const drawing = context(result);
    drawing.imageSmoothingEnabled = !settings.pixelArt;
    drawing.imageSmoothingQuality = 'high';
    drawing.drawImage(image, Math.floor((result.width - width) / 2), Math.floor((result.height - height) / 2),
      width, height);
    return result;
  },
  /** @param {import('./canvas.js').Surface} image */
  intensity(image) {
    const result = canvas(image.width, image.height);
    const drawing = context(result);
    drawing.drawImage(image, 0, 0);
    const pixels = drawing.getImageData(0, 0, result.width, result.height);
    const { data } = pixels;
    for (let index = 0; index < data.length; index += 4) {
      const luminance = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
      data[index + 3] = Math.round(luminance * data[index + 3] / 255);
      data[index] = data[index + 1] = data[index + 2] = 255;
    }
    drawing.putImageData(pixels, 0, 0);
    return result;
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{threshold: number}} settings
   */
  clearAlpha(image, { threshold }) {
    const result = crop(image, 0, 0, image.width, image.height);
    const drawing = context(result);
    const pixels = drawing.getImageData(0, 0, result.width, result.height);
    // Match the original cleanup cutoff, rounded to an 8-bit alpha value.
    const limit = Math.round(threshold * 255 / 100);
    for (let index = 3; index < pixels.data.length; index += 4) {
      if (pixels.data[index] < limit) pixels.data[index] = 0;
    }
    drawing.putImageData(pixels, 0, 0);
    return result;
  },
  trim,
  /**
   * @param {Surface} image
   * @param {{units: string, top: number, right: number, bottom: number, left: number}} settings
   */
  clip(image, settings) {
    /** @param {number} amount @param {number} dimension */
    const pixels = (amount, dimension) => Math.round(settings.units === 'percentage'
      ? amount * dimension / 100
      : amount);
    const left = pixels(settings.left, image.width);
    const top = pixels(settings.top, image.height);
    const width = image.width - left - pixels(settings.right, image.width);
    const height = image.height - top - pixels(settings.bottom, image.height);
    if (width <= 0 || height <= 0) throw new Error('Clip must leave at least one pixel on each axis.');
    if (width === image.width && height === image.height) return image;
    return crop(image, left, top, width, height);
  },
  contour,
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{rotation: string}} settings
   */
  rotate(image, { rotation }) {
    const degrees = Number(rotation);
    if (degrees === 0) return image;
    const swapAxes = degrees === 90 || degrees === 270;
    const result = canvas(swapAxes ? image.height : image.width, swapAxes ? image.width : image.height);
    const drawing = context(result);
    drawing.translate(result.width / 2, result.height / 2);
    drawing.rotate(degrees * Math.PI / 180);
    drawing.drawImage(image, -image.width / 2, -image.height / 2);
    return result;
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{horizontal: boolean, vertical: boolean}} settings
   */
  flip(image, { horizontal, vertical }) {
    if (!horizontal && !vertical) return image;
    const result = canvas(image.width, image.height);
    const drawing = context(result);
    drawing.translate(horizontal ? image.width : 0, vertical ? image.height : 0);
    drawing.scale(horizontal ? -1 : 1, vertical ? -1 : 1);
    drawing.drawImage(image, 0, 0);
    return result;
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{mode: string, units: string, left: number, top: number, right: number, bottom: number, width: number, height: number}} settings
   */
  pad(image, settings) {
    const fixed = settings.mode === 'fixed';
    /**
     * @param {number} margin
     * @param {number} dimension
     */
    const marginPixels = (margin, dimension) => settings.units === 'percentage'
      ? Math.round(margin * dimension / 100)
      : margin;
    const leftMargin = marginPixels(settings.left, image.width);
    const topMargin = marginPixels(settings.top, image.height);
    const width = fixed ? settings.width : image.width + leftMargin + marginPixels(settings.right, image.width);
    const height = fixed ? settings.height : image.height + topMargin + marginPixels(settings.bottom, image.height);

    if (width < image.width || height < image.height) throw new Error('Image is too large for the fixed canvas.');
    const result = canvas(width, height);
    const left = fixed ? Math.floor((width - image.width) / 2) : leftMargin;
    const top = fixed ? Math.floor((height - image.height) / 2) : topMargin;
    context(result).drawImage(image, left, top);
    return result;
  },
  /**
   * @param {import('./canvas.js').Surface} image
   * @param {{color: string}} settings
   */
  background(image, { color }) {
    return background(image, color);
  },
};

/**
 * @param {import('./canvas.js').Surface} image
 * @param {RecipeStep} step
 */
function applyWatermark(image, { settings, watermark }) {
  if (!watermark?.image) throw new Error('Choose a watermark image in the Watermark step.');
  const overlay = watermark.image;
  const scale = Math.min(image.width / overlay.width, image.height / overlay.height) * /** @type {number} */ (settings.size) / 100;
  const width = Math.max(1, Math.round(overlay.width * scale));
  const height = Math.max(1, Math.round(overlay.height * scale));
  const spaceX = image.width - width;
  const spaceY = image.height - height;
  const position = /** @type {string} */ (settings.position);
  const left = position.endsWith('left') ? 0
    : position.endsWith('right') ? spaceX : Math.round(spaceX / 2);
  const top = position.startsWith('top') ? 0
    : position.startsWith('bottom') ? spaceY : Math.round(spaceY / 2);

  const result = canvas(image.width, image.height);
  const drawing = context(result);
  drawing.drawImage(image, 0, 0);
  drawing.globalAlpha = /** @type {number} */ (settings.opacity) / 100;
  drawing.drawImage(overlay, left, top, width, height);
  return result;
}

/**
 * @param {RecipeStep[]} steps
 * @param {string} extractionId
 */
export function extractionKey(steps, extractionId) {
  const upstream = steps.slice(0, steps.findIndex(step => step.id === extractionId));
  const framing = new Set(['trim', 'clip', 'contour', 'rotate', 'flip', 'pad']);
  // Pixel-only edits matter when an ensuing trim can respond to their pixels.
  const lastTrim = upstream.findLastIndex(step => step.enabled && step.type === 'trim');
  return JSON.stringify(upstream.flatMap(/** @returns {unknown[][]} */ (
    /** @type {RecipeStep} */ { type, enabled, settings, watermark },
    index,
  ) => {
    if (!enabled) return [];
    if (type === 'resize') {
      const { mode, units, limitOutputSize, percentage, heightPercentage, width, height, pixelArt } = settings;
      const sizing = { mode, units };
      if (units === 'percentage') Object.assign(sizing, { percentage, heightPercentage });
      if (units === 'pixels' || (mode === 'fit' && limitOutputSize)) Object.assign(sizing, { width, height });
      return [[type, index < lastTrim ? { ...sizing, pixelArt } : sizing]];
    }
    if (index < lastTrim) {
      if (type === 'watermark') return [[type, settings, watermark?.revision]];
      if (type === 'dropShadow' && !settings.spread) {
        const { spread, ...legacySettings } = settings;
        return [[type, legacySettings]];
      }
      return [[type, settings]];
    }
    if (type === 'contour') {
      const placement = settings.placement ?? 'outside';
      if (placement === 'inside' || !settings.thickness) return [];
      return [[type, { thickness: settings.thickness, placement }]];
    }
    if (framing.has(type)) return [[type, settings]];
    const effectBounds = effectFraming(type, settings);
    return effectBounds ? [[type, effectBounds]] : [];
  }));
}

/**
 * @param {Selection | undefined} selection
 * @param {RecipeStep[]} steps
 * @param {string} extractionId
 */
export function selectionStatus(selection, steps, extractionId) {
  if (selection?.skipped) return 'Skipped';
  if (!selection?.shapes.length) return 'Needs selections';
  return selection.key === extractionKey(steps, extractionId) ? null : 'Review selections';
}

export const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * @param {RecipeStep} step
 * @param {Surface} image
 * @param {(message: string) => void} reportIssue
 */
function runTransform(step, image, reportIssue) {
  // The recipe field definitions supply the settings for the selected operation.
  const type = /** @type {keyof typeof transforms} */ (step.type);
  const transform = /** @type {(image: Surface, settings: RecipeStep['settings'], reportIssue: (message: string) => void) => Surface} */ (
    /** @type {unknown} */ (transforms[type])
  );
  return transform(image, step.settings, reportIssue);
}

/**
 * @param {Surface} image
 * @param {RecipeStep[]} steps
 * @param {Map<string, Selection>} selections
 * @param {{ stopAt?: string, signal?: AbortSignal, previewPixelBudget?: number }} [options]
 */
export async function runRecipe(image, steps, selections, options = {}) {
  const { stopAt, signal, previewPixelBudget = Infinity } = options;
  /** @type {SurfacePart[]} */
  let outputs = [{ image, part: null }];
  /** @type {ImageIssue[]} */
  const issues = [];
  for (const step of steps) {
    if (!step.enabled) continue;
    await yieldToBrowser();
    signal?.throwIfAborted();
    /** @type {SurfacePart[]} */
    const nextOutputs = [];
    let nextPixels = 0;
    /**
     * @param {{part: number | null}} item
     * @param {(reportIssue: (message: string) => void) => Surface | null} makeImage
     */
    const transform = (item, makeImage) => {
      /** @param {string} message */
      const reportIssue = message => issues.push({ part: item.part, type: step.type, message });
      try {
        const result = makeImage(reportIssue);
        if (!result) {
          reportIssue('No visible pixels remained.');
          return;
        }
        const pixels = result.width * result.height;
        if (nextPixels + pixels > previewPixelBudget) {
          reportIssue(previewBudgetMessage);
          return;
        }
        nextPixels += pixels;
        nextOutputs.push({ ...item, image: result });
      } catch (error) {
        reportIssue(error instanceof Error ? error.message : String(error));
      }
    };

    if (step.type === 'extract' && outputs.length) {
      const selection = selections.get(step.id);
      const status = selectionStatus(selection, steps, step.id);
      if (!selection || status) return { outputs: [], issues, status };
      const source = outputs[0].image;
      for (const [index, shape] of selection.shapes.entries()) {
        await yieldToBrowser();
        signal?.throwIfAborted();
        transform({ part: index + 1 }, () => extract(source, shape, previewPixelBudget - nextPixels));
      }
    } else if (step.type !== 'extract') {
      for (const item of outputs) {
        await yieldToBrowser();
        signal?.throwIfAborted();
        transform(item, reportIssue => step.type === 'watermark'
          ? applyWatermark(item.image, step)
          : runTransform(step, item.image, reportIssue));
      }
    }
    outputs = nextOutputs;
    if (step.id === stopAt || !outputs.length) break;
  }
  return { outputs, issues };
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {ExportSettings} settings
 */
export function exportSurface(image, settings) {
  if (settings.format === 'jpeg') return background(image, settings.background);
  if (settings.format === 'png' && settings.pngFlatten) return background(image, settings.pngBackground);
  return image;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {ExportSettings} settings
 */
export async function encode(image, settings) {
  const mime = 'image/' + settings.format;
  const surface = exportSurface(image, settings);
  /** @param {number} quality @returns {Promise<Blob | null>} */
  const nativeEncode = quality => 'convertToBlob' in surface
    ? surface.convertToBlob({ type: mime, quality: quality / 100 })
    : new Promise(resolve => surface.toBlob(resolve, mime, quality / 100));
  const advancedWebP = settings.format === 'webp' && settings.webpMode && settings.webpMode !== 'browser';
  const blob = advancedWebP ? null : await nativeEncode(settings.format === 'jpeg' && settings.jpegGoal === 'size' ? 100 : settings.quality);
  if (blob?.type !== mime && settings.format === 'webp') {
    const { encodeWebP } = await import('../export/webp.js');
    return encodeWebP(readPixels(surface), settings);
  }
  if (blob?.type !== mime) throw new Error(settings.format.toUpperCase() + ' encoding is unavailable in this browser.');
  if (settings.format === 'jpeg' && settings.jpegGoal === 'size' && blob.size > settings.targetSize * 1024) {
    return encodeJpegToSize(nativeEncode, settings.targetSize);
  }
  return blob;
}

/**
 * @param {(quality: number) => Promise<Blob | null>} encodeQuality
 * @param {number} targetKiB
 */
async function encodeJpegToSize(encodeQuality, targetKiB) {
  let lowestQuality = 1;
  let highestQuality = 99;
  let best;
  while (lowestQuality <= highestQuality) {
    const quality = Math.floor((lowestQuality + highestQuality) / 2);
    const candidate = await encodeQuality(quality);
    if (candidate?.type !== 'image/jpeg') throw new Error('JPEG encoding failed.');
    if (candidate.size <= targetKiB * 1024) {
      best = candidate;
      lowestQuality = quality + 1;
    } else {
      highestQuality = quality - 1;
    }
  }
  if (!best) throw new Error('JPEG could not fit within ' + targetKiB + ' KiB at this resolution.');
  return best;
}
