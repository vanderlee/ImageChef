// A Gaussian approximation for browsers without Canvas 2D filters. Each
// sliding box pass is linear in the scanline length, independent of radius.
/** @param {number} sigma */
function boxRadii(sigma) {
  const smaller = Math.floor((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2);
  const larger = smaller + 1;
  const smallerVariance = smaller * (smaller + 1) / 3;
  const largerVariance = larger * (larger + 1) / 3;
  const largerCount = Math.round((sigma * sigma - 3 * smallerVariance) / (largerVariance - smallerVariance));
  return Array.from({ length: 3 }, (_, index) => index < largerCount ? larger : smaller);
}

/**
 * @param {Float32Array} line
 * @param {Float32Array} scratch
 * @param {number} length
 * @param {number[]} radii
 */
function blurLine(line, scratch, length, radii) {
  let source = line;
  let target = scratch;
  for (const radius of radii) {
    if (!radius) continue;

    let total = 0;
    for (let index = 0; index < radius; index++) total += source[index];
    const divisor = 2 * radius + 1;
    for (let index = 0; index < length; index++) {
      if (index + radius < length) total += source[index + radius];
      if (index > radius) total -= source[index - radius - 1];
      target[index] = total / divisor;
    }
    [source, target] = [target, source];
  }
  return source;
}

/**
 * @param {ImageData | import('./canvas.js').AlphaMask} source
 * @param {ImageData} target
 * @param {number} sigma
 * @param {number} left
 * @param {number} top
 */
export function blurPixels(source, target, sigma, left, top) {
  const { width, height } = target;
  const radii = boxRadii(sigma);
  const padding = radii.reduce((sum, radius) => sum + radius, 0);
  const line = new Float32Array(Math.max(width, height) + 2 * padding);
  const scratch = new Float32Array(line.length);
  const firstColumn = Math.max(-padding, left);
  const lastColumn = Math.min(width + padding, left + source.width);
  const firstRow = Math.max(-padding, top);
  const lastRow = Math.min(height + padding, top + source.height);
  if (firstColumn >= lastColumn || firstRow >= lastRow) return;

  const intermediate = new Float32Array(width * (lastRow - firstRow));
  const alpha = new Uint16Array(width * height);
  const mask = 'alpha' in source ? source.alpha : undefined;
  const rgba = 'data' in source ? source.data : undefined;
  for (const channel of rgba ? [3, 0, 1, 2] : [3]) {
    for (let row = firstRow; row < lastRow; row++) {
      line.fill(0);
      for (let column = firstColumn; column < lastColumn; column++) {
        const pixel = (row - top) * source.width + column - left;
        const coverage = mask?.[pixel] ?? rgba?.[pixel * 4 + 3] ?? 0;
        line[column + padding] = channel === 3 || !rgba ? coverage : rgba[pixel * 4 + channel] * coverage / 255;
      }
      const horizontal = blurLine(line, scratch, width + 2 * padding, radii);
      intermediate.set(horizontal.subarray(padding, padding + width), (row - firstRow) * width);
    }
    for (let column = 0; column < width; column++) {
      line.fill(0);
      for (let row = firstRow; row < lastRow; row++) {
        line[row + padding] = intermediate[(row - firstRow) * width + column];
      }
      const vertical = blurLine(line, scratch, height + 2 * padding, radii);
      for (let row = 0; row < height; row++) {
        const pixel = row * width + column;
        const value = vertical[row + padding];
        if (channel === 3) {
          alpha[pixel] = Math.round(Math.max(0, Math.min(255, value)) * 257);
          target.data[pixel * 4 + 3] = value;
        } else if (alpha[pixel]) {
          target.data[pixel * 4 + channel] = value * 65535 / alpha[pixel];
        }
      }
    }
  }
}
