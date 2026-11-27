import { canvas, context, readPixels, rgb } from './canvas.js';
import { layerEffects, effectFraming } from './layer-effects.js';
import { adjustments } from './adjustments.js';

export { canvas };

export async function decode(file) {
  const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(file).catch(() => null) : null;
  if (bitmap) {
    try {
      const result = canvas(bitmap.width, bitmap.height);
      context(result).drawImage(bitmap, 0, 0);
      return result;
    } finally {
      bitmap.close();
    }
  }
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

export async function isAnimated(file) {
  let bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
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

function crop(image, left, top, width, height) {
  const result = canvas(width, height);
  context(result).drawImage(image, left, top, width, height, 0, 0, width, height);
  return result;
}

function matchesColor(pixels, offset, red, green, blue, alpha) {
  return pixels[offset + 3] === alpha
    && (alpha === 0 || (pixels[offset] === red && pixels[offset + 1] === green && pixels[offset + 2] === blue));
}

function hasConsistentBorder(width, height, matches) {
  for (let column = 0; column < width; column++) {
    if (!matches(column * 4) || !matches(((height - 1) * width + column) * 4)) return false;
  }
  for (let row = 1; row < height - 1; row++) {
    if (!matches(row * width * 4) || !matches(((row + 1) * width - 1) * 4)) return false;
  }
  return true;
}

function trim(image, { mode, color, threshold }, reportIssue) {
  const { width, height } = image;
  const pixels = context(image).getImageData(0, 0, width, height).data;
  const alphaLimit = (threshold ?? 0) * 255 / 100;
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

function extract(image, shape) {
  const bounds = shape.points.reduce((range, point) => ({
    left: Math.min(range.left, point.x), top: Math.min(range.top, point.y),
    right: Math.max(range.right, point.x), bottom: Math.max(range.bottom, point.y),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  const left = Math.max(0, Math.floor(bounds.left));
  const top = Math.max(0, Math.floor(bounds.top));
  const width = Math.min(image.width, Math.ceil(bounds.right)) - left;
  const height = Math.min(image.height, Math.ceil(bounds.bottom)) - top;
  if (width < 1 || height < 1) return null;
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
  resize(image, settings) {
    const ratio = Math.min(settings.width / image.width, settings.height / image.height, settings.upscale ? Infinity : 1);
    const result = canvas(Math.max(1, Math.round(image.width * ratio)), Math.max(1, Math.round(image.height * ratio)));
    const drawing = context(result);
    drawing.imageSmoothingQuality = 'high';
    drawing.drawImage(image, 0, 0, result.width, result.height);
    return result;
  },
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
  contour,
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
  flip(image, { horizontal, vertical }) {
    if (!horizontal && !vertical) return image;
    const result = canvas(image.width, image.height);
    const drawing = context(result);
    drawing.translate(horizontal ? image.width : 0, vertical ? image.height : 0);
    drawing.scale(horizontal ? -1 : 1, vertical ? -1 : 1);
    drawing.drawImage(image, 0, 0);
    return result;
  },
  pad(image, settings) {
    const fixed = settings.mode === 'fixed';
    const width = fixed ? settings.width : image.width + settings.left + settings.right;
    const height = fixed ? settings.height : image.height + settings.top + settings.bottom;
    if (width < image.width || height < image.height) throw new Error('Image is too large for the fixed canvas.');
    const result = canvas(width, height);
    const left = fixed ? Math.floor((width - image.width) / 2) : settings.left;
    const top = fixed ? Math.floor((height - image.height) / 2) : settings.top;
    context(result).drawImage(image, left, top);
    return result;
  },
  background(image, { color }) {
    return background(image, color);
  },
};

export function extractionKey(steps, extractionId) {
  const upstream = steps.slice(0, steps.findIndex(step => step.id === extractionId));
  const framing = new Set(['resize', 'trim', 'contour', 'rotate', 'flip', 'pad']);
  // Pixel-only edits matter when an ensuing trim can respond to their pixels.
  const lastTrim = upstream.findLastIndex(step => step.enabled && step.type === 'trim');
  return JSON.stringify(upstream.flatMap(({ type, enabled, settings }, index) => {
    if (!enabled) return [];
    if (index < lastTrim) return [[type, settings]];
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

export function selectionStatus(selection, steps, extractionId) {
  if (selection?.skipped) return 'Skipped';
  if (!selection?.shapes.length) return 'Needs selections';
  return selection.key === extractionKey(steps, extractionId) ? null : 'Review selections';
}

export const yieldToBrowser = () => new Promise(resolve => setTimeout(resolve, 0));

export async function runRecipe(image, steps, selections, { stopAt, signal } = {}) {
  let outputs = [{ image, part: null }];
  const issues = [];
  for (const step of steps) {
    if (!step.enabled) continue;
    await yieldToBrowser();
    signal?.throwIfAborted();
    const nextOutputs = [];
    const transform = (item, makeImage) => {
      const reportIssue = message => issues.push({ part: item.part, type: step.type, message });
      try {
        const result = makeImage(reportIssue);
        if (result) nextOutputs.push({ ...item, image: result });
        else reportIssue('No visible pixels remained.');
      } catch (error) {
        reportIssue(error.message);
      }
    };

    if (step.type === 'extract' && outputs.length) {
      const selection = selections.get(step.id);
      const status = selectionStatus(selection, steps, step.id);
      if (status) return { outputs: [], issues, status };
      const source = outputs[0].image;
      for (const [index, shape] of selection.shapes.entries()) {
        await yieldToBrowser();
        signal?.throwIfAborted();
        transform({ part: index + 1 }, () => extract(source, shape));
      }
    } else if (step.type !== 'extract') {
      for (const item of outputs) {
        await yieldToBrowser();
        signal?.throwIfAborted();
        transform(item, reportIssue => transforms[step.type](item.image, step.settings, reportIssue));
      }
    }
    outputs = nextOutputs;
    if (step.id === stopAt || !outputs.length) break;
  }
  return { outputs, issues };
}

export async function encode(image, settings) {
  const mime = 'image/' + settings.format;
  const surface = settings.format === 'jpeg' ? background(image, settings.background) : image;
  const blob = await new Promise(resolve => surface.toBlob(resolve, mime, settings.quality / 100));
  if (blob?.type !== mime && settings.format === 'webp') {
    const { encodeWebP } = await import('./webp.js');
    return encodeWebP(context(surface).getImageData(0, 0, surface.width, surface.height), settings.quality);
  }
  if (blob?.type !== mime) throw new Error(settings.format.toUpperCase() + ' encoding is unavailable in this browser.');
  return blob;
}
