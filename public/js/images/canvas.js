import { blurPixels } from './blur.js';

/**
 * @typedef {HTMLCanvasElement | OffscreenCanvas} Surface
 * @typedef {{ width: number, height: number, alpha: Uint8Array }} AlphaMask
 */

export const maxCanvasPixels = 16_777_216;

/**
 * @param {number} width
 * @param {number} height
 */
export function fitsCanvas(width, height) {
  return width >= 1 && height >= 1 && width <= 16384 && height <= 16384 && width * height <= maxCanvasPixels;
}

/**
 * @param {number} width
 * @param {number} height
 */
export function validateCanvasSize(width, height) {
  // A predictable working limit keeps failed files from exhausting the tab.
  if (!fitsCanvas(width, height)) {
    throw new Error('Image dimensions exceed the working canvas limit.');
  }
}

/**
 * @param {number} width
 * @param {number} height
 */
export function canvas(width, height) {
  validateCanvasSize(width, height);
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'function') {
    return new OffscreenCanvas(width, height);
  }
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  return surface;
}

/** @param {Surface} image */
export function context(image) {
  const drawing = image.getContext('2d', { willReadFrequently: true });
  if (!drawing) throw new Error('Canvas 2D context is unavailable.');
  return drawing;
}

/**
 * @param {Surface | AlphaMask} image
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 */
export function renderBlur(image, width, height, radius, left = 0, top = 0) {
  const result = canvas(width, height);
  const drawing = context(result);
  if ('alpha' in image || (radius && !('filter' in drawing))) {
    const pixels = drawing.createImageData(width, height);
    blurPixels('alpha' in image ? image : readPixels(image), pixels, radius, left, top);
    drawing.putImageData(pixels, 0, 0);
  } else {
    if (radius) drawing.filter = 'blur(' + radius + 'px)';
    drawing.drawImage(image, left, top);
    if (radius) drawing.filter = 'none';
  }
  return result;
}

/** @param {Surface} image */
export function readPixels(image) {
  return context(image).getImageData(0, 0, image.width, image.height);
}

/**
 * @param {Surface} image
 * @param {(pixels: Uint8ClampedArray) => void} edit
 */
export function editPixels(image, edit) {
  const pixels = readPixels(image);
  edit(pixels.data);
  const result = canvas(image.width, image.height);
  context(result).putImageData(pixels, 0, 0);
  return result;
}

/**
 * @param {string} color
 * @returns {[number, number, number]}
 */
export function rgb(color) {
  const packed = Number.parseInt(color.slice(1), 16);
  return [packed >> 16, (packed >> 8) & 255, packed & 255];
}

/**
 * @param {number} red
 * @param {number} green
 * @param {number} blue
 */
export function brightness(red, green, blue) {
  return (2126 * red + 7152 * green + 722 * blue) / 10000;
}
