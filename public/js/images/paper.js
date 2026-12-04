import { editPixels, rgb } from './canvas.js';

/**
 * @param {Uint8ClampedArray} pixels
 * @param {number} offset
 * @param {number[]} matte
 */
function colorDistance(pixels, offset, matte) {
  return Math.max(Math.abs(pixels[offset] - matte[0]),
    Math.abs(pixels[offset + 1] - matte[1]), Math.abs(pixels[offset + 2] - matte[2])) * 100 / 255;
}

/**
 * @param {Uint8ClampedArray} pixels
 * @param {number} offset
 * @param {number[]} matte
 * @param {number} coverage
 */
function removeMatte(pixels, offset, matte, coverage) {
  for (let channel = 0; channel < 3; channel++) {
    const color = matte[channel] + (pixels[offset + channel] - matte[channel]) / coverage;
    pixels[offset + channel] = Math.round(Math.max(0, Math.min(255, color)));
  }
}

/**
 * @param {Uint8ClampedArray} pixels
 * @param {number} width
 * @param {number} height
 * @param {number[]} matte
 * @param {number} tolerance
 * @param {number} softness
 */
function connectedPaper(pixels, width, height, matte, tolerance, softness) {
  /** @param {number} index */
  const visited = new Uint8Array(width * height);
  const queue = new Uint32Array(visited.length);
  let end = 0;
  /** @param {number} index */
  const visit = index => {
    if (visited[index]) return;

    const offset = index * 4;
    const distance = colorDistance(pixels, offset, matte);
    if (pixels[offset + 3] && distance > tolerance && distance >= tolerance + softness) return;

    visited[index] = 1;
    queue[end++] = index;
  };

  for (let column = 0; column < width; column++) {
    visit(column);
    visit((height - 1) * width + column);
  }
  for (let row = 1; row < height - 1; row++) {
    visit(row * width);
    visit(row * width + width - 1);
  }
  for (let head = 0; head < end; head++) {
    const index = queue[head];
    const column = index % width;
    if (column > 0) visit(index - 1);
    if (column + 1 < width) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index + width < visited.length) visit(index + width);
  }
  return visited;
}

/**
 * @param {import('./canvas.js').Surface} image
 * @param {{mode: string, tolerance: number, softness: number, edgesOnly: boolean, decontaminate: boolean, matte: string}} settings
 */
export function paperToTransparency(image, settings) {
  const { mode, tolerance, softness, edgesOnly, decontaminate } = settings;
  const matte = rgb(settings.matte);
  return editPixels(image, pixels => {
    if (mode === 'matte') {
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const alpha = pixels[offset + 3];
        if (alpha > 0 && alpha < 255) removeMatte(pixels, offset, matte, alpha / 255);
      }
      return;
    }

    const connected = edgesOnly
      ? connectedPaper(pixels, image.width, image.height, matte, tolerance, softness)
      : null;
    for (let index = 0; index < pixels.length / 4; index++) {
      const offset = index * 4;
      const alpha = pixels[offset + 3];
      if (!alpha || (connected && !connected[index])) continue;

      const distance = colorDistance(pixels, offset, matte);
      const coverage = distance <= tolerance ? 0 : softness ? Math.min(1, (distance - tolerance) / softness) : 1;
      pixels[offset + 3] = Math.round(alpha * coverage);
      if (decontaminate && pixels[offset + 3] && coverage < 1) removeMatte(pixels, offset, matte, coverage);
    }
  });
}
