import test from 'node:test';
import assert from 'node:assert/strict';
import { blurPixels } from '../blur.js';
import { extractionKey, runRecipe } from '../images.js';
import { makeRecipe, makeStep, parseRecipe, presets, serializeRecipe } from '../recipes.js';

const white = [255, 255, 255, 255];
const black = [0, 0, 0, 255];
const transparent = [50, 10, 20, 0];

function image(rows) {
  return {
    width: rows[0].length,
    height: rows.length,
    getContext: () => ({ getImageData: () => ({ data: rows.flat(2) }) }),
  };
}

globalThis.document = {
  createElement: () => {
    const canvas = {};
    canvas.getContext = () => ({
      drawImage(source, left, top, width, height) {
        canvas.crop = { source, left, top, width, height };
      },
      putImageData(pixels) {
        canvas.pixels = pixels.data;
      },
    });
    return canvas;
  },
};

async function trim(input, settings) {
  const { outputs, issues } = await runRecipe(input, [makeStep('trim', settings)], new Map());
  return { output: outputs[0]?.image, messages: issues.map(issue => issue.message) };
}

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
      { type: 'posterize', settings: { palette: 'levels', levels: 7, dithering: 'none' }, enabled: true },
      { type: 'posterize', settings: { palette: 'NES', levels: 4, dithering: 'none' }, enabled: false },
    ]);
  }
});

test('Black & White uses brightness and dithers midtones while preserving alpha', async () => {
  async function posterize(rows, dithering) {
    const source = image(rows);
    const pixels = new Uint8ClampedArray(rows.flat(2));
    source.getContext = () => ({ getImageData: () => ({ data: pixels }) });
    const step = makeStep('posterize', { palette: 'Black & White', dithering });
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
  }
});
