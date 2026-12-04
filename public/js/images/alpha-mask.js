import { canvas, context, fitsCanvas, readPixels } from './canvas.js';

// Sliding extrema along a row or column. Each sample enters and leaves the deque once.
/**
 * @param {Uint8Array} source
 * @param {number} start
 * @param {number} stride
 * @param {number} length
 * @param {number} radius
 * @param {boolean} grow
 * @param {Int32Array} deque
 * @param {Uint8Array} line
 */
function scanLine(source, start, stride, length, radius, grow, deque, line) {
  let head = 0;
  let tail = 0;
  let next = 0;
  for (let position = 0; position < length; position++) {
    while (head < tail && deque[head] < position - radius) head++;
    while (next < length && next <= position + radius) {
      const sample = source[start + next * stride];
      while (head < tail) {
        const previous = source[start + deque[tail - 1] * stride];
        if (grow ? previous > sample : previous < sample) break;
        tail--;
      }
      deque[tail++] = next++;
    }
    line[position] = !grow && (position < radius || position + radius >= length)
      ? 0 : source[start + deque[head] * stride];
  }
}

/**
 * @param {Uint8Array} source
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 * @param {boolean} grow
 * @param {string} shape
 */
function morphMask(source, width, height, radius, grow, shape) {
  const result = new Uint8Array(source.length);
  const deque = new Int32Array(Math.max(width, height));
  const line = new Uint8Array(deque.length);
  if (shape === 'square') {
    const horizontal = new Uint8Array(source.length);
    for (let row = 0; row < height; row++) {
      scanLine(source, row * width, 1, width, radius, grow, deque, line);
      horizontal.set(line.subarray(0, width), row * width);
    }
    for (let column = 0; column < width; column++) {
      scanLine(horizontal, column, width, height, radius, grow, deque, line);
      for (let row = 0; row < height; row++) result[row * width + column] = line[row];
    }
    return result;
  }

  // A disk is the union of horizontal chords. Each chord uses the same sliding window.
  if (!grow) result.fill(255, radius * width, Math.max(radius, height - radius) * width);
  for (let vertical = -radius; vertical <= radius; vertical++) {
    const chordRadius = Math.floor(Math.sqrt(radius ** 2 - vertical ** 2));
    const first = Math.max(0, vertical);
    const last = Math.min(height, height + vertical);
    for (let row = first; row < last; row++) {
      const start = row * width;
      scanLine(source, start - vertical * width, 1, width, chordRadius, grow, deque, line);
      for (let column = 0; column < width; column++) {
        const index = start + column;
        const sample = line[column];
        if (grow ? sample > result[index] : sample < result[index]) result[index] = sample;
      }
    }
  }
  return result;
}

/**
 * @param {number} radius
 * @param {string} shape
 */
function nearestOffsets(radius, shape) {
  const offsets = [];
  for (let row = -radius; row <= radius; row++) {
    for (let column = -radius; column <= radius; column++) {
      const distance = row ** 2 + column ** 2;
      if (shape === 'square' || distance <= radius ** 2) offsets.push({ row, column, distance });
    }
  }
  return offsets.sort((first, second) => first.distance - second.distance);
}

/**
 * @param {Uint8ClampedArray} pixels
 * @param {number} width
 * @param {number} height
 */
function alphaChannel(pixels, width, height, padding = 0) {
  const stride = width + 2 * padding;
  const alpha = new Uint8Array(stride * (height + 2 * padding));
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      alpha[(row + padding) * stride + column + padding] = pixels[(row * width + column) * 4 + 3];
    }
  }
  return alpha;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{mode: string, radius: number, shape: string}} settings
 */
export function morphAlpha(image, { mode, radius, shape }) {
  if (!radius) return image;

  const { width, height } = image;
  const source = readPixels(image).data;
  const result = canvas(width, height);
  const drawing = context(result);
  const pixels = drawing.createImageData(width, height);
  const alpha = alphaChannel(source, width, height);
  const grow = mode === 'grow';
  const mask = morphMask(alpha, width, height, radius, grow, shape);
  const neighbors = grow ? nearestOffsets(radius, shape) : [];
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index]) continue;

    let winner = index;
    if (mask[index] > alpha[index]) {
      const row = Math.floor(index / width);
      const column = index % width;
      for (const neighbor of neighbors) {
        const sourceRow = row + neighbor.row;
        const sourceColumn = column + neighbor.column;
        if (sourceRow < 0 || sourceRow >= height || sourceColumn < 0 || sourceColumn >= width) continue;

        const candidate = sourceRow * width + sourceColumn;
        if (alpha[candidate] !== mask[index]) continue;

        winner = candidate;
        break;
      }
    }
    const offset = index * 4;
    const winningOffset = winner * 4;
    pixels.data[offset] = source[winningOffset];
    pixels.data[offset + 1] = source[winningOffset + 1];
    pixels.data[offset + 2] = source[winningOffset + 2];
    pixels.data[offset + 3] = mask[index];
  }
  drawing.putImageData(pixels, 0, 0);
  return result;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {number} radius
 */
export function spreadAlpha(image, radius) {
  const width = image.width + 2 * radius;
  const height = image.height + 2 * radius;
  const source = alphaChannel(readPixels(image).data, image.width, image.height, radius);
  const mask = morphMask(source, width, height, radius, true, 'round');
  // Keep the off-canvas halo available to the blur even when it cannot fit on a canvas.
  if (!fitsCanvas(width, height)) return { width, height, alpha: mask };
  const surface = canvas(width, height);
  const drawing = context(surface);
  const pixels = drawing.createImageData(width, height);
  for (let index = 0; index < mask.length; index++) pixels.data[index * 4 + 3] = mask[index];
  drawing.putImageData(pixels, 0, 0);
  return surface;
}
