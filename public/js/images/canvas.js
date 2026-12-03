import { blurPixels } from './blur.js';

export function fitsCanvas(width, height) {
  return width >= 1 && height >= 1 && width <= 16384 && height <= 16384 && width * height <= 16777216;
}

export function validateCanvasSize(width, height) {
  // A predictable working limit keeps failed files from exhausting the tab.
  if (!fitsCanvas(width, height)) {
    throw new Error('Image dimensions exceed the working canvas limit.');
  }
}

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

export function context(image) {
  return image.getContext('2d', { willReadFrequently: true });
}

export function renderBlur(image, width, height, radius, left = 0, top = 0) {
  const result = canvas(width, height);
  const drawing = context(result);
  if (image.alpha || (radius && !('filter' in drawing))) {
    const pixels = drawing.createImageData(width, height);
    blurPixels(image.alpha ? image : readPixels(image), pixels, radius, left, top);
    drawing.putImageData(pixels, 0, 0);
  } else {
    if (radius) drawing.filter = 'blur(' + radius + 'px)';
    drawing.drawImage(image, left, top);
    if (radius) drawing.filter = 'none';
  }
  return result;
}

export function readPixels(image) {
  return context(image).getImageData(0, 0, image.width, image.height);
}

export function editPixels(image, edit) {
  const pixels = readPixels(image);
  edit(pixels.data);
  const result = canvas(image.width, image.height);
  context(result).putImageData(pixels, 0, 0);
  return result;
}

export function rgb(color) {
  const packed = Number.parseInt(color.slice(1), 16);
  return [packed >> 16, (packed >> 8) & 255, packed & 255];
}

export function brightness(red, green, blue) {
  return (2126 * red + 7152 * green + 722 * blue) / 10000;
}
