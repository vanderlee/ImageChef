import { expect, test } from '@playwright/test';

const red = [255, 0, 0, 255];
const blue = [0, 0, 255, 255];
const black = [0, 0, 0, 255];
const white = [255, 255, 255, 255];
const clear = [0, 0, 0, 0];

const cases = [
  { type: 'intensity', input: [black, white], expected: [clear, white] },
  { type: 'clearAlpha', settings: { threshold: 50 }, input: [[255, 0, 0, 127], [255, 0, 0, 128]],
    expected: [clear, [255, 0, 0, 128]] },
  { type: 'hueSaturation', settings: { hue: 120 }, input: [red, clear], expected: [[0, 255, 0, 255], clear] },
  { type: 'levels', settings: { black: 64, white: 192 }, input: [[64, 128, 192, 255]], expected: [[0, 128, 255, 255]] },
  { type: 'gradientMap', settings: { dark: '#ff0000', light: '#0000ff' }, input: [black, white], expected: [red, blue] },
  { type: 'threshold', settings: { cutoff: 128 }, input: [[127, 127, 127, 255], [128, 128, 128, 255]],
    expected: [black, white] },
  { type: 'pixelize', settings: { scale: 2 }, input: [red, clear, blue],
    expected: [[255, 0, 0, 128], [255, 0, 0, 128], blue] },
  { type: 'colorOverlay', settings: { color: '#0000ff', opacity: 100 }, input: [red, clear], expected: [blue, clear] },
  { type: 'gradientOverlay', settings: { startColor: '#ff0000', endColor: '#0000ff', angle: 0 },
    input: [black, clear, black], expected: [red, clear, blue] },
  { type: 'innerShadow', settings: { color: '#000000', opacity: 100, offsetX: 1, offsetY: 0, blur: 0 },
    input: [white, white, clear], expected: [black, white, clear] },
  { type: 'dropShadow', settings: { color: '#0000ff', opacity: 100, offsetX: 1, offsetY: 0, blur: 0, expand: true },
    input: [red], expected: [red, blue] },
  { type: 'contour', settings: { color: '#0000ff', thickness: 30, placement: 'inside' },
    width: 3, input: Array(9).fill(red), expected: [blue, blue, blue, blue, red, blue, blue, blue, blue] },
  { type: 'background', settings: { color: '#ffffff' }, input: [red, clear], expected: [red, white] },
];

for (const { type, settings, input, expected, width = input.length } of cases) {
  test(type + ' renders expected RGBA pixels on Canvas', async ({ page }) => {
    await page.goto('./');
    const height = input.length / width;
    const result = await page.evaluate(async ({ type, settings, input, width, height }) => {
      const { canvas, runRecipe } = await import('./js/images/images.js');
      const { makeStep } = await import('./js/recipes/recipes.js');
      const source = canvas(width, height);
      const drawing = source.getContext('2d');
      drawing.putImageData(new ImageData(Uint8ClampedArray.from(input.flat()), width, height), 0, 0);

      const { outputs, issues } = await runRecipe(source, [makeStep(type, settings)], new Map());
      const image = outputs[0]?.image;
      const pixels = image && image.getContext('2d').getImageData(0, 0, image.width, image.height).data;
      return { issues, width: image?.width, height: image?.height, pixels: pixels && Array.from(pixels) };
    }, { type, settings, input, width, height });
    expect(result).toEqual({ issues: [], width: expected.length / height, height, pixels: expected.flat() });
  });
}

test('blur and feather soften coverage while feather keeps the source color', async ({ page }) => {
  await page.goto('./');
  const result = await page.evaluate(async () => {
    const { canvas, runRecipe } = await import('./js/images/images.js');
    const { makeStep } = await import('./js/recipes/recipes.js');
    const source = canvas(15, 15);
    const drawing = source.getContext('2d');
    drawing.fillStyle = '#ff0000';
    drawing.fillRect(4, 4, 7, 7);
    drawing.fillStyle = '#0000ff';
    drawing.fillRect(7, 4, 4, 7);

    const results = [];
    for (const type of ['gaussianBlur', 'featherAlpha']) {
      const { outputs } = await runRecipe(source, [makeStep(type, { radius: 2 })], new Map());
      const image = outputs[0].image;
      const context = image.getContext('2d');
      results.push({
        size: [image.width, image.height],
        outsideAlpha: context.getImageData(3, 7, 1, 1).data[3],
        edgePixel: Array.from(context.getImageData(6, 4, 1, 1).data),
      });
    }
    return results;
  });
  const [blurred, feathered] = result;
  for (const { size, outsideAlpha, edgePixel } of result) {
    expect(size).toEqual([15, 15]);
    expect(outsideAlpha).toBeGreaterThan(0);
    expect(edgePixel[3]).toBeGreaterThan(0);
    expect(edgePixel[3]).toBeLessThan(255);
  }
  expect(blurred.edgePixel[2]).toBeGreaterThan(0);
  expect(feathered.edgePixel.slice(0, 3)).toEqual([255, 0, 0]);
});

test('inner and outer glows affect different sides of an edge, and bevel styles reverse the lighting', async ({ page }) => {
  await page.goto('./');
  const result = await page.evaluate(async () => {
    const { canvas, runRecipe } = await import('./js/images/images.js');
    const { makeStep } = await import('./js/recipes/recipes.js');
    const source = canvas(19, 19);
    const drawing = source.getContext('2d');
    drawing.fillStyle = '#808080';
    drawing.fillRect(5, 5, 9, 9);
    const cases = [
      ['outerGlow', { color: '#0000ff', opacity: 100, radius: 2 }, [12, 17], [13, 17]],
      ['innerGlow', { color: '#ffffff', opacity: 100, radius: 2 }, [4, 9], [5, 9]],
      ['bevelEmboss', { size: 2, angle: 0, opacity: 100, style: 'Raised' }, [4, 9], [5, 9]],
      ['bevelEmboss', { size: 2, angle: 0, opacity: 100, style: 'Recessed' }, [4, 9], [5, 9]],
    ];
    const results = [];
    for (const [type, settings, outsidePoint, edgePoint] of cases) {
      const { outputs } = await runRecipe(source, [makeStep(type, settings)], new Map());
      const image = outputs[0].image;
      const context = image.getContext('2d');
      const pixelAt = point => Array.from(context.getImageData(...point, 1, 1).data);
      results.push({ size: [image.width, image.height], outside: pixelAt(outsidePoint), edge: pixelAt(edgePoint) });
    }
    return results;
  });
  const [outer, inner, raised, recessed] = result;
  expect(outer.size).toEqual([35, 35]);
  expect(outer.outside[2]).toBe(255);
  expect(outer.outside[3]).toBeGreaterThan(0);
  expect(outer.edge).toEqual([128, 128, 128, 255]);
  expect(inner.size).toEqual([19, 19]);
  expect(inner.outside).toEqual(clear);
  expect(inner.edge[0]).toBeGreaterThan(128);
  expect(inner.edge[3]).toBe(255);
  expect(raised.edge[0]).toBeLessThan(128);
  expect(recessed.edge[0]).toBeGreaterThan(128);
  expect(raised.outside).toEqual(clear);
  expect(recessed.outside).toEqual(clear);
});

test('unsharp mask increases edge contrast and respects the detail threshold', async ({ page }) => {
  await page.goto('./');
  const result = await page.evaluate(async () => {
    const { canvas, runRecipe } = await import('./js/images/images.js');
    const { makeStep } = await import('./js/recipes/recipes.js');
    const source = canvas(24, 16);
    const drawing = source.getContext('2d');
    drawing.fillStyle = '#606060';
    drawing.fillRect(0, 0, 12, 16);
    drawing.fillStyle = '#a0a0a0';
    drawing.fillRect(12, 0, 12, 16);
    const results = [];
    for (const threshold of [0, 255]) {
      const step = makeStep('unsharpMask', { radius: 2, amount: 100, threshold });
      const { outputs } = await runRecipe(source, [step], new Map());
      const context = outputs[0].image.getContext('2d');
      results.push(Array.from(context.getImageData(11, 8, 2, 1).data));
    }
    return results;
  });
  const [sharpened, unchanged] = result;
  expect(sharpened[0]).toBeLessThan(96);
  expect(sharpened[4]).toBeGreaterThan(160);
  expect([sharpened[3], sharpened[7]]).toEqual([255, 255]);
  expect(unchanged).toEqual([96, 96, 96, 255, 160, 160, 160, 255]);
});
