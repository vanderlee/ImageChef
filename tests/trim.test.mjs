import test from 'node:test';
import assert from 'node:assert/strict';
import { blurPixels } from '../public/js/images/blur.js';
import { extractionKey, runRecipe, selectionStatus } from '../public/js/images/images.js';
import { makeRecipe, makeStep, parseRecipe, presets, serializeRecipe } from '../public/js/recipes/recipes.js';

const white = [255, 255, 255, 255];
const black = [0, 0, 0, 255];
const transparent = [50, 10, 20, 0];

async function applyFilter(type, settings, rows) {
  const input = image(rows);
  const result = await runRecipe(input, [makeStep(type, settings)], new Map());
  assert.deepEqual(result.issues, []);
  return result.outputs[0].image;
}

test('Paper extraction removes off-white paper, preserves faint marks and respects enclosed detail', async () => {
  const offWhite = [250, 250, 250, 255];
  const gray = [190, 190, 190, 128];
  const result = await applyFilter('paperToTransparency', {}, [
    [offWhite, gray, transparent],
    [black, black, black],
    [black, white, black],
    [black, black, black],
  ]);
  assert.equal(result.pixels[3], 0);
  assert.ok(result.pixels[7] > 0 && result.pixels[7] < 128);
  assert.equal(result.pixels[11], 0);
  assert.deepEqual(result.pixels.slice(28, 32), white);
});

test('Matte cleanup preserves alpha and opaque artwork', async () => {
  for (const [matte, fringe] of [['#ffffff', [255, 127, 127, 128]], ['#000000', [128, 0, 0, 128]]]) {
    const result = await applyFilter('paperToTransparency', { mode: 'matte', matte }, [[white, fringe]]);
    assert.deepEqual(result.pixels, [...white, 255, 0, 0, 128]);
  }
});

test('Alpha morphology uses the selected footprint and propagates the winning color', async () => {
  const red = [255, 0, 0, 128];
  const rows = [[transparent, transparent, transparent], [transparent, red, transparent],
    [transparent, transparent, transparent]];
  const round = await applyFilter('morphAlpha', { mode: 'grow', radius: 1 }, rows);
  assert.deepEqual(Array.from(round.pixels.filter((_, index) => index % 4 === 3)), [0, 128, 0, 128, 128, 128, 0, 128, 0]);
  assert.deepEqual(Array.from(round.pixels.slice(4, 8)), red);
  const square = await applyFilter('morphAlpha', { mode: 'grow', radius: 1, shape: 'square' }, rows);
  assert.deepEqual(Array.from(square.pixels), Array.from({ length: 9 }, () => red).flat());
  const shrunk = await applyFilter('morphAlpha', { mode: 'shrink', radius: 1 },
    Array.from({ length: 3 }, () => [white, white, white]));
  assert.deepEqual(Array.from(shrunk.pixels.filter((_, index) => index % 4 === 3)), [0, 0, 0, 0, 255, 0, 0, 0, 0]);
  const identity = await applyFilter('morphAlpha', { radius: 0 }, rows);
  assert.equal(identity.pixels, undefined);
});

test('Grow fills a one-pixel hole with the nearest winning color and leaves visible ties alone', async () => {
  const red = [255, 0, 0, 255];
  const blue = [0, 0, 255, 255];
  const result = await applyFilter('morphAlpha', { mode: 'grow', radius: 1, shape: 'square' },
    [[red, blue, red], [blue, transparent, blue], [red, blue, red]]);
  assert.deepEqual(Array.from(result.pixels.slice(12, 24)), [...blue, ...blue, ...blue]);
  assert.deepEqual(Array.from(result.pixels.slice(0, 4)), red);
});

test('Cleanup settings round-trip and legacy shadow spread defaults to zero', () => {
  const recipe = makeRecipe();
  recipe.steps = [makeStep('paperToTransparency'), makeStep('morphAlpha', { shape: 'square' }),
    makeStep('dropShadow', { spread: 3, expand: true }), makeStep('extract')];
  const saved = JSON.parse(serializeRecipe(recipe));
  assert.deepEqual(parseRecipe(JSON.stringify(saved)).steps.map(step => step.settings),
    recipe.steps.map(step => step.settings));
  const [shadow, extract] = recipe.steps.slice(2);
  const original = { ...shadow, settings: { ...shadow.settings, spread: 0 } };
  const legacy = { ...original, settings: { ...original.settings } };
  delete legacy.settings.spread;
  assert.equal(extractionKey([legacy, extract], extract.id), extractionKey([original, extract], extract.id));
  const trimStep = makeStep('trim');
  assert.equal(extractionKey([legacy, trimStep, extract], extract.id),
    extractionKey([original, trimStep, extract], extract.id));
  assert.notEqual(extractionKey([shadow, extract], extract.id), extractionKey([original, extract], extract.id));
  assert.equal(extractionKey([{ ...shadow, settings: { ...shadow.settings, expand: false } }, extract], extract.id), '[]');
  saved.steps = [saved.steps[2]];
  delete saved.steps[0].settings.spread;
  for (const version of [1, 2]) {
    saved.version = version;
    assert.equal(parseRecipe(JSON.stringify(saved)).steps[0].settings.spread, 0);
  }
});

function image(rows) {
  return {
    width: rows[0].length,
    height: rows.length,
    getContext: () => ({ getImageData: () => ({ data: rows.flat(2) }) }),
  };
}

test('Clipped shadow spread works when the padded mask exceeds the canvas limit', async () => {
  const row = Array(16384).fill(transparent);
  row[0] = white;
  const result = await runRecipe(image([row]), [
    makeStep('dropShadow', { spread: 1, blur: 0, offsetX: 2, offsetY: 0, expand: false }),
  ], new Map());
  assert.deepEqual(result.issues, []);
  const output = result.outputs[0].image;
  assert.deepEqual([output.width, output.height], [16384, 1]);
  assert.deepEqual(Array.from(output.pixels.filter((_, index) => index % 4 === 3).slice(0, 5)),
    [0, 255, 255, 255, 0]);
});

test('Saved polygons with zero area or no overlap are reported per part', async () => {
  const source = image(Array.from({ length: 10 }, () => Array(10).fill(white)));
  const step = makeStep('extract');
  const polygon = coordinates => ({ tool: 'polygon', points: coordinates.map(([x, y]) => ({ x, y })) });
  const shapes = [
    polygon([[2, 2], [5, 5], [8, 8]]),
    polygon([[8, 15], [15, 8], [15, 15]]),
    polygon([[2, 2], [8, 2], [2, 8]]),
  ];
  const selections = new Map([[step.id, { shapes, key: extractionKey([step], step.id) }]]);
  const { outputs, issues } = await runRecipe(source, [step], selections);
  assert.deepEqual(outputs.map(output => output.part), [3]);
  assert.deepEqual(issues.map(issue => issue.part), [1, 2]);
  assert.ok(issues.every(issue => issue.message === 'The selection has no area inside the image.'));
});

test('Old WebP recipes load without retaining the retired hidden RGB option', () => {
  const recipe = makeRecipe();
  assert.equal(Object.hasOwn(recipe.export, 'webpExact'), false);
  recipe.export = { ...recipe.export, format: 'webp', webpMode: 'lossless', webpExact: true };
  for (const version of [1, 2]) {
    const source = JSON.parse(serializeRecipe(recipe));
    source.version = version;
    source.export.webpExact = true;
    const restored = parseRecipe(JSON.stringify(source));
    assert.equal(restored.export.webpMode, 'lossless');
    assert.equal(Object.hasOwn(restored.export, 'webpExact'), false);
    assert.equal(Object.hasOwn(JSON.parse(serializeRecipe(restored)).export, 'webpExact'), false);
  }
});

globalThis.document = {
  createElement: () => {
    const canvas = {};
    canvas.getContext = () => ({
      save() {},
      translate() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      clip() {},
      restore() {},
      fillRect() {},
      drawImage(source, left, top, width, height) {
        canvas.crop = { source, left, top, width, height };
      },
      putImageData(pixels) {
        canvas.pixels = pixels.data;
      },
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    });
    return canvas;
  },
};

async function trim(input, settings) {
  const { outputs, issues } = await runRecipe(input, [makeStep('trim', settings)], new Map());
  return { output: outputs[0]?.image, messages: issues.map(issue => issue.message) };
}

test('Pad rounds percentage margins against the input width and height', async () => {
  const input = { width: 120, height: 35 };
  const recipe = makeRecipe();
  recipe.steps = [makeStep('pad', { units: 'percentage', top: 10, right: 20, bottom: 30, left: 5 })];
  const saved = JSON.parse(serializeRecipe(recipe));
  const { outputs, issues } = await runRecipe(input, parseRecipe(JSON.stringify(saved)).steps, new Map());
  assert.deepEqual(issues, []);
  const padded = outputs[0].image;
  assert.deepEqual([padded.width, padded.height, padded.crop.left, padded.crop.top], [150, 50, 6, 4]);

  delete saved.steps[0].settings.units;
  for (const version of [1, 2]) {
    saved.version = version;
    const legacy = await runRecipe(input, parseRecipe(JSON.stringify(saved)).steps, new Map());
    assert.deepEqual(legacy.issues, []);
    const padded = legacy.outputs[0].image;
    assert.deepEqual([padded.width, padded.height, padded.crop.left, padded.crop.top], [145, 75, 5, 10]);
  }
});

test('Watermark fits the chosen position and keeps its image out of recipe JSON', async () => {
  const recipe = makeRecipe();
  const image = { width: 100, height: 60 };
  const watermark = { width: 40, height: 20 };
  const step = makeStep('watermark', { position: 'bottom right', size: 30 });
  step.watermark = { image: watermark, revision: 'session asset' };
  recipe.steps.push(step);

  const { outputs, issues } = await runRecipe(image, recipe.steps, new Map());
  assert.deepEqual(issues, []);
  const result = outputs[0].image;
  assert.deepEqual([result.width, result.height], [100, 60]);
  assert.deepEqual(result.crop, { source: watermark, left: 70, top: 45, width: 30, height: 15 });

  const restored = parseRecipe(serializeRecipe(recipe));
  assert.deepEqual(restored.steps[0].settings, step.settings);
  const missing = await runRecipe(image, restored.steps, new Map());
  assert.equal(missing.outputs.length, 0);
  assert.match(missing.issues[0].message, /Choose a watermark image/);
});

test('Replacing a watermark requires selection review when an upstream trim can move the bounds', () => {
  const watermark = makeStep('watermark');
  const trim = makeStep('trim');
  const extract = makeStep('extract');
  const steps = [watermark, trim, extract];
  watermark.watermark = { revision: 'original' };
  const saved = { key: extractionKey(steps, extract.id), shapes: [{}] };
  assert.equal(selectionStatus(saved, steps, extract.id), null);

  watermark.watermark = { revision: 'replacement' };
  assert.equal(selectionStatus(saved, steps, extract.id), 'Review selections');
});

test('Trim defaults to transparency and keeps faint pixels', async () => {
  assert.equal(makeStep('trim').settings.mode, 'transparency');
  const { output, messages } = await trim(image([[transparent, [255, 255, 255, 1], black, transparent]]));
  assert.equal(output.width, 2);
  assert.deepEqual(messages, []);
});

test('Specific color matches only exact opaque pixels', async () => {
  const { output } = await trim(image([[white, [255, 255, 255, 128], [254, 255, 255, 255], white]]),
    { mode: 'color', color: '#ffffff' });
  assert.equal(output.width, 2);
});

test('Auto-detect compares the entire border and treats zero-alpha pixels as equal', async () => {
  const matching = image([
    [transparent, transparent, [0, 0, 0, 0]],
    [transparent, black, transparent],
    [transparent, transparent, transparent],
  ]);
  assert.equal((await trim(matching, { mode: 'auto' })).output.width, 1);

  const mixed = image([[white, white, white], [white, black, white], [white, black, white]]);
  const { output, messages } = await trim(mixed, { mode: 'auto' });
  assert.equal(output, mixed);
  assert.deepEqual(messages, ['The outer border contains mixed pixels.']);
});

test('Trim crops only the bounding rectangle around the remaining pixels', async () => {
  const input = image([
    [white, white, white, white, white],
    [white, black, white, black, white],
    [white, white, white, white, white],
  ]);
  const { output } = await trim(input, { mode: 'auto' });
  assert.deepEqual(output.crop, { source: input, left: 1, top: 1, width: 3, height: 1 });
});

test('Trim keeps the image and reports when every pixel matches', async () => {
  const input = image([[transparent]]);
  const { output, messages } = await trim(input);
  assert.equal(output, input);
  assert.deepEqual(messages, ['The entire image matches the trim background.']);
});

test('Resize preserves Pixel art in recipes and defaults to smoothing for older recipes', () => {
  const recipe = makeRecipe();
  recipe.steps.push(makeStep('resize', { pixelArt: true }));
  const saved = serializeRecipe(recipe);
  assert.equal(parseRecipe(saved).steps[0].settings.pixelArt, true);

  const olderRecipe = JSON.parse(saved);
  delete olderRecipe.steps[0].settings.pixelArt;
  for (const version of [1, 2]) {
    olderRecipe.version = version;
    assert.equal(parseRecipe(JSON.stringify(olderRecipe)).steps[0].settings.pixelArt, false);
  }
});

test('Resize supports all modes in pixels and percentages', async () => {
  const targets = [
    { units: 'pixels', width: 12, height: 12 },
    { units: 'percentage', percentage: 150, heightPercentage: 300 },
  ];
  for (const target of targets) {
    for (const [mode, expected] of [['stretch', [12, 12]], ['fit', [12, 6]], ['contain', [12, 12]]]) {
      const step = makeStep('resize', { ...target, mode });
      const { outputs } = await runRecipe({ width: 8, height: 4 }, [step], new Map());
      const output = outputs[0].image;
      assert.deepEqual([output.width, output.height], expected);
      if (mode === 'contain') {
        assert.deepEqual([output.crop.left, output.crop.top, output.crop.width, output.crop.height], [0, 3, 12, 6]);
      }
    }
  }
});

test('Resize scales both axes and optionally caps the result', async () => {
  const recipe = makeRecipe();
  recipe.steps.push(makeStep('resize', { units: 'percentage', percentage: 200, heightPercentage: 200,
    limitOutputSize: true, width: 12, height: 12, pixelArt: true }));
  const { steps } = parseRecipe(serializeRecipe(recipe));
  assert.equal(steps[0].settings.pixelArt, true);
  const dimensions = async () => {
    const { outputs } = await runRecipe({ width: 8, height: 4 }, steps, new Map());
    return [outputs[0].image.width, outputs[0].image.height];
  };
  assert.deepEqual(await dimensions(), [12, 6]);
  steps[0].settings.limitOutputSize = false;
  assert.deepEqual(await dimensions(), [16, 8]);
});

test('Resize imports older fit settings and preserves the bounds lock', () => {
  const recipe = makeRecipe();
  recipe.steps.push(makeStep('resize', { lockBounds: true }));
  const saved = JSON.parse(serializeRecipe(recipe));
  assert.equal(parseRecipe(JSON.stringify(saved)).steps[0].settings.lockBounds, true);

  saved.steps[0].settings = { width: 80, height: 60, upscale: false };
  for (const version of [1, 2]) {
    saved.version = version;
    const { settings } = parseRecipe(JSON.stringify(saved)).steps[0];
    assert.equal(settings.limitOutputSize, true);
    assert.equal(settings.percentage, 100);
    assert.equal(settings.lockBounds, false);
  }
});

test('Previous percentage recipes ignore fit bounds and previous upscaling still reaches the bounds', async () => {
  const recipe = makeRecipe();
  recipe.steps.push(makeStep('resize'));
  const saved = JSON.parse(serializeRecipe(recipe));
  saved.steps[0].settings = { width: 12, height: 12, upscale: true, mode: 'percentage', percentage: 200 };
  const dimensions = async () => {
    const { steps } = parseRecipe(JSON.stringify(saved));
    const { outputs } = await runRecipe({ width: 8, height: 4 }, steps, new Map());
    return [outputs[0].image.width, outputs[0].image.height];
  };
  assert.deepEqual(await dimensions(), [16, 8]);
  saved.steps[0].settings.mode = 'fit';
  assert.deepEqual(await dimensions(), [12, 6]);
  saved.steps[0].settings = { width: 10, height: 10, percentage: 200, limitOutputSize: true };
  assert.deepEqual(await dimensions(), [10, 5]);
});

test('Saved selections track active Resize dimensions and ignore the bounds lock', () => {
  const resize = makeStep('resize', { units: 'percentage', limitOutputSize: false });
  const extract = makeStep('extract');
  const steps = [resize, extract];
  const selection = { shapes: [{}], key: extractionKey(steps, extract.id) };

  resize.settings.lockBounds = true;
  resize.settings.width = 50;
  assert.equal(selectionStatus(selection, steps, extract.id), null);

  resize.settings.limitOutputSize = true;
  assert.equal(selectionStatus(selection, steps, extract.id), 'Review selections');
});

test('Trim settings and extraction preset cutoffs survive recipe import', () => {
  const recipe = makeRecipe(presets.find(preset => preset.name === 'Extract parts'));
  recipe.steps.push(makeStep('trim', { mode: 'color', color: '#123456' }));
  assert.deepEqual(parseRecipe(serializeRecipe(recipe)).steps.map(step => step.settings),
    recipe.steps.map(step => step.settings));
  const legacy = JSON.parse(serializeRecipe(recipe));
  legacy.steps[1].settings = { threshold: 5 };
  assert.equal(parseRecipe(JSON.stringify(legacy)).steps[1].settings.threshold, 5);
  legacy.steps[1].settings = {};
  assert.equal(parseRecipe(JSON.stringify(legacy)).steps[1].settings.mode, 'transparency');
});

test('Recipe descriptions survive export and import and are optional for older recipes', () => {
  const recipe = makeRecipe();
  assert.equal(recipe.description, '');
  recipe.description = 'Prepare images for the catalog.\nUse the selected regions.';
  const saved = JSON.parse(serializeRecipe(recipe));
  assert.equal(saved.version, 2);
  assert.equal(parseRecipe(JSON.stringify(saved)).description, recipe.description);

  delete saved.description;
  for (const version of [1, 2]) {
    assert.equal(parseRecipe(JSON.stringify({ ...saved, version })).description, '');
  }
  assert.throws(() => parseRecipe(JSON.stringify({ ...saved, description: 123 })), /description/);
});

test('Contour color survives recipe import and older recipes default to black', () => {
  const recipe = makeRecipe();
  recipe.steps.push(makeStep('contour', { thickness: 15, color: '#123456' }));
  const saved = JSON.parse(serializeRecipe(recipe));
  assert.equal(parseRecipe(JSON.stringify(saved)).steps[0].settings.color, '#123456');
  saved.steps[0].settings.color = 'red';
  assert.throws(() => parseRecipe(JSON.stringify(saved)), /invalid setting: Color/);

  delete saved.steps[0].settings.color;
  for (const version of [1, 2]) {
    saved.version = version;
    assert.deepEqual(parseRecipe(JSON.stringify(saved)).steps[0].settings,
      { thickness: 15, color: '#000000', placement: 'outside' });
  }
});

test('Contour color only invalidates selections when a later trim can affect framing', () => {
  const contour = makeStep('contour');
  const trimStep = makeStep('trim', { mode: 'auto' });
  const extract = makeStep('extract');
  const key = extractionKey([contour, extract], extract.id);
  const trimmedKey = extractionKey([contour, trimStep, extract], extract.id);

  contour.settings.color = '#123456';
  assert.equal(extractionKey([contour, extract], extract.id), key);
  assert.notEqual(extractionKey([contour, trimStep, extract], extract.id), trimmedKey);
});

test('Effect settings survive a version 2 recipe round trip', () => {
  const recipe = makeRecipe();
  const types = ['dropShadow', 'colorOverlay', 'outerGlow', 'innerShadow', 'innerGlow',
    'gradientOverlay', 'bevelEmboss', 'hueSaturation', 'levels', 'gradientMap', 'threshold',
    'posterize', 'gaussianBlur', 'featherAlpha', 'unsharpMask', 'pixelize'];
  recipe.steps = types.map(type => makeStep(type));
  recipe.steps[0].settings.expand = true;
  const posterize = recipe.steps.find(step => step.type === 'posterize');
  posterize.settings.palette = 'VGA';
  posterize.settings.dithering = 'ordered';
  posterize.settings.ditheringAmount = 45;

  assert.deepEqual(parseRecipe(serializeRecipe(recipe)).steps.map(({ type, settings }) => ({ type, settings })),
    recipe.steps.map(({ type, settings }) => ({ type, settings })));
});

test('Selection framing follows contour placement and expanding shadows', () => {
  const extract = makeStep('extract');
  const contour = makeStep('contour', { placement: 'inside' });
  const shadow = makeStep('dropShadow');
  const key = () => extractionKey([contour, shadow, extract], extract.id);

  const originalKey = key();
  contour.settings.color = '#123456';
  contour.settings.thickness = 20;
  shadow.settings.offsetX = -12;
  assert.equal(key(), originalKey);
  shadow.settings.expand = true;
  assert.notEqual(key(), originalKey);
  const expandedKey = key();
  contour.settings.placement = 'centered';
  assert.notEqual(key(), expandedKey);
});

test('Software blur includes off-canvas source pixels and keeps hue at transparent edges', () => {
  const source = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) };
  const target = { width: 3, height: 1, data: new Uint8ClampedArray(12) };

  blurPixels(source, target, 1, -1, 0);

  assert.equal(target.data[0], 255);
  assert.deepEqual(Array.from(target.data.slice(1, 3)), [0, 0]);
  assert.ok(target.data[3] > target.data[7]);
  assert.equal(target.data[11], 0);
});

test('Posterize migrates both legacy step formats and keeps enabled state', () => {
  const saved = JSON.parse(serializeRecipe(makeRecipe()));
  saved.steps = [
    { type: 'posterize', settings: { levels: 7 }, enabled: true },
    { type: 'palettize', settings: { palette: 'NES' }, enabled: false },
  ];

  for (const version of [1, 2]) {
    const { steps } = parseRecipe(JSON.stringify({ ...saved, version }));
    assert.deepEqual(steps.map(({ type, settings, enabled }) => ({ type, settings, enabled })), [
      { type: 'posterize', settings: { palette: 'levels', levels: 7, dithering: 'none', ditheringAmount: 100 }, enabled: true },
      { type: 'posterize', settings: { palette: 'NES', levels: 4, dithering: 'none', ditheringAmount: 100 }, enabled: false },
    ]);
  }
});

test('Brightness / Contrast adjusts RGB and preserves alpha after recipe import', async () => {
  const recipe = makeRecipe();
  const source = image([[[64, 128, 192, 127]]]);
  source.getContext = () => ({ getImageData: () => ({ data: new Uint8ClampedArray([64, 128, 192, 127]) }) });

  const cases = [
    [{ amount: 50 }, [32, 128, 224, 127]],
    [{ amount: -50 }, [96, 128, 160, 127]],
    [{ brightness: 50 }, [160, 192, 224, 127]],
    [{ brightness: -50 }, [32, 64, 96, 127]],
    [{ brightness: 50, amount: -50 }, [176, 192, 208, 127]],
  ];
  for (const [settings, expected] of cases) {
    recipe.steps = [makeStep('contrast', settings)];
    const { steps } = parseRecipe(serializeRecipe(recipe));
    const { outputs, issues } = await runRecipe(source, steps, new Map());
    assert.deepEqual(issues, []);
    assert.deepEqual(Array.from(outputs[0].image.pixels), expected);
  }

  const { outputs } = await runRecipe(source, [makeStep('contrast')], new Map());
  assert.equal(outputs[0].image, source);
});

test('Black & White uses brightness and dithers midtones while preserving alpha', async () => {
  async function posterize(rows, dithering, ditheringAmount = 100) {
    const source = image(rows);
    const pixels = new Uint8ClampedArray(rows.flat(2));
    source.getContext = () => ({ getImageData: () => ({ data: pixels }) });
    const step = makeStep('posterize', { palette: 'Black & White', dithering, ditheringAmount });
    const { outputs, issues } = await runRecipe(source, [step], new Map());
    assert.deepEqual(issues, []);
    return Array.from(outputs[0].image.pixels);
  }

  assert.deepEqual(await posterize([[[0, 255, 0, 127], [255, 0, 0, 255], transparent]], 'none'),
    [255, 255, 255, 127, 0, 0, 0, 255, ...transparent]);
  const midtone = [100, 100, 100, 255];
  const row = [[midtone, midtone, midtone, midtone]];
  for (const [dithering, expected] of [['ordered', [255, 0, 255, 0]], ['floydSteinberg', [0, 255, 0, 0]]]) {
    const pixels = await posterize(row, dithering);
    assert.deepEqual(pixels.filter((_, index) => index % 4 === 0), expected);
    assert.deepEqual(await posterize(row, dithering, 0), await posterize(row, 'none'));
  }
  const reduced = await posterize(row, 'ordered', 25);
  assert.deepEqual(reduced.filter((_, index) => index % 4 === 0), [255, 0, 0, 0]);
  const reducedDiffusion = await posterize(row, 'floydSteinberg', 50);
  assert.deepEqual(reducedDiffusion.filter((_, index) => index % 4 === 0), [0, 0, 0, 255]);

  const column = [120, 107, 125].map(tone => [[tone, tone, tone, 127]]);
  for (const [dithering, expected] of [
    ['stucki', [0, 255, 0]],
    ['atkinson', [0, 0, 255]],
    ['sierra', [0, 0, 255]],
  ]) {
    const recipe = makeRecipe();
    recipe.steps = [makeStep('posterize', { dithering })];
    assert.equal(parseRecipe(serializeRecipe(recipe)).steps[0].settings.dithering, dithering);
    const pixels = await posterize(column, dithering);
    assert.deepEqual(pixels, expected.flatMap(tone => [tone, tone, tone, 127]));
    assert.deepEqual(await posterize(column, dithering, 0), await posterize(column, 'none'));
  }
});

test('Posterize matches saturated green to a gray of similar perceived lightness', async () => {
  const rows = [[[0, 255, 0, 255], [170, 170, 170, 127], transparent]];
  const source = image(rows);
  const pixels = new Uint8ClampedArray(rows.flat(2));
  source.getContext = () => ({ getImageData: () => ({ data: pixels }) });
  const step = makeStep('posterize', { palette: 'Grayscale', dithering: 'none' });

  const { outputs, issues } = await runRecipe(source, [step], new Map());

  assert.deepEqual(issues, []);
  assert.deepEqual(Array.from(outputs[0].image.pixels), [170, 170, 170, 255, 170, 170, 170, 127, ...transparent]);
});

test('Posterize saves and applies all six four-color CGA palettes', async () => {
  const palettes = {
    'CGA 0 (Low)': ['000000', '00aa00', 'aa0000', 'aa5500'],
    'CGA 0 (High)': ['000000', '55ff55', 'ff5555', 'ffff55'],
    'CGA 1 (Low)': ['000000', '00aaaa', 'aa00aa', 'aaaaaa'],
    'CGA 1 (High)': ['000000', '55ffff', 'ff55ff', 'ffffff'],
    'CGA Mode 5 (Low)': ['000000', '00aaaa', 'aa0000', 'aaaaaa'],
    'CGA Mode 5 (High)': ['000000', '55ffff', 'ff5555', 'ffffff'],
  };
  for (const [palette, colors] of Object.entries(palettes)) {
    const row = colors.map(color => [...color.match(/../g).map(channel => parseInt(channel, 16)), 255]);
    const source = image([row]);
    const pixels = new Uint8ClampedArray(row.flat());
    source.getContext = () => ({ getImageData: () => ({ data: pixels }) });
    const recipe = makeRecipe();
    recipe.steps = [makeStep('posterize', { palette })];
    const restored = parseRecipe(serializeRecipe(recipe));
    assert.equal(restored.steps[0].settings.palette, palette);

    const { outputs, issues } = await runRecipe(source, restored.steps, new Map());
    assert.deepEqual(issues, []);
    assert.deepEqual(outputs[0].image.pixels, pixels);
  }
});

test('Old closeAfterExport recipes load without retaining the retired option', () => {
  const recipe = makeRecipe();
  assert.equal(Object.hasOwn(recipe.export, 'closeAfterExport'), false);
  for (const version of [1, 2]) {
    const source = JSON.parse(serializeRecipe(recipe));
    source.version = version;
    source.export.closeAfterExport = true;
    const restored = parseRecipe(JSON.stringify(source));
    assert.equal(Object.hasOwn(restored.export, 'closeAfterExport'), false);
    assert.equal(Object.hasOwn(JSON.parse(serializeRecipe(restored)).export, 'closeAfterExport'), false);
  }
});
