import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportFieldVisible, exportFields, makeRecipe, makeStep, operations, parseRecipe, presets, serializeRecipe,
} from '../public/js/recipes/recipes.js';

const recipeData = recipe => JSON.parse(serializeRecipe(recipe));

test('every preset and operation round-trips without persisting step IDs', () => {
  const allOperations = makeRecipe();
  allOperations.steps = Object.keys(operations).map((type, index) => makeStep(type, {}, index % 2 === 0));

  for (const recipe of [allOperations, ...presets.map(makeRecipe)]) {
    const saved = recipeData(recipe);
    const restored = parseRecipe(JSON.stringify(saved));
    assert.equal(saved.version, 2);
    assert.deepEqual(recipeData(restored), saved, recipe.name);
    assert.ok(saved.steps.every(step => !Object.hasOwn(step, 'id')));
    assert.ok(restored.steps.every((step, index) => step.id !== recipe.steps[index].id));
    assert.equal(new Set(restored.steps.map(step => step.id)).size, restored.steps.length);
  }
});

test('version 1 combined operations expand in order with their settings and enabled state', () => {
  const legacy = recipeData(makeRecipe());
  legacy.version = 1;
  legacy.steps = [
    { type: 'cleanup', enabled: false, settings: { threshold: 25 } },
    { type: 'rotate', enabled: true, settings: { rotation: '90', horizontal: true, vertical: false } },
    { type: 'extract', enabled: true, settings: { threshold: 7 } },
  ];

  const saved = recipeData(parseRecipe(JSON.stringify(legacy)));
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.steps, [
    { type: 'clearAlpha', enabled: false, settings: { threshold: 25 } },
    { type: 'trim', enabled: false, settings: { mode: 'transparency', color: '#ffffff', threshold: 0 } },
    { type: 'rotate', enabled: true, settings: { rotation: '90' } },
    { type: 'flip', enabled: true, settings: { horizontal: true, vertical: false } },
    { type: 'extract', enabled: true, settings: {} },
    { type: 'trim', enabled: true, settings: { mode: 'transparency', color: '#ffffff', threshold: 7 } },
  ]);
});

const invalidRecipes = [
  ['unsupported version', data => { data.version = 3; }, /Unsupported recipe version/],
  ['long name', data => { data.name = 'x'.repeat(121); }, /needs a name/],
  ['non-text description', data => { data.description = 42; }, /description must be text/],
  ['non-array steps', data => { data.steps = {}; }, /list of steps/],
  ['unknown operation', data => { data.steps[0].type = 'constructor'; }, /unsupported operation/],
  ['non-boolean enabled state', data => { data.steps[0].enabled = 1; }, /needs an enabled setting/],
  ['array settings', data => { data.steps[0].settings = []; }, /must contain settings/],
  ['unknown setting', data => { data.steps[0].settings.extra = true; }, /unsupported setting: extra/],
  ['short color', data => { data.steps[0].settings.color = '#abc'; }, /invalid setting: Background/],
  ['unsupported format', data => { data.export.format = 'gif'; }, /invalid setting: Format/],
  ['fractional quality', data => { data.export.quality = 50.5; }, /invalid setting: Quality/],
  ['out-of-range quality', data => { data.export.quality = 101; }, /invalid setting: Quality/],
  ['string boolean', data => { data.export.pngFlatten = 'false'; }, /invalid setting: Fill PNG/],
  ['missing required field', data => { delete data.export.quality; }, /invalid setting: Quality/],
  ['second extraction even when disabled', data => {
    data.steps.push(makeStep('extract'), makeStep('extract', {}, false));
  }, /Only one Extract Parts/],
];

for (const [label, change, error] of invalidRecipes) {
  test('recipe import rejects ' + label, () => {
    const recipe = makeRecipe();
    recipe.steps = [makeStep('background')];
    const data = recipeData(recipe);
    change(data);

    assert.throws(() => parseRecipe(JSON.stringify(data)), error);
  });
}

test('malformed JSON fails before recipe validation', () => {
  assert.throws(() => parseRecipe('{'), SyntaxError);
});

const visibilityCases = [
  ['PNG', { format: 'png' }, ['pngFlatten']],
  ['flattened PNG', { format: 'png', pngFlatten: true }, ['pngFlatten', 'pngBackground']],
  ['JPEG quality', { format: 'jpeg' }, ['jpegGoal', 'quality', 'background']],
  ['JPEG size', { format: 'jpeg', jpegGoal: 'size' }, ['jpegGoal', 'targetSize', 'background']],
  ['browser WebP', { format: 'webp' }, ['webpMode', 'quality']],
  ['lossless WebP', { format: 'webp', webpMode: 'lossless' }, ['webpMode', 'webpEffort']],
  ['near-lossless WebP', { format: 'webp', webpMode: 'nearLossless' },
    ['webpMode', 'webpNearLossless', 'webpEffort']],
  ['lossy WebP quality', { format: 'webp', webpMode: 'lossy' },
    ['webpMode', 'webpGoal', 'quality', 'webpEffort', 'webpAlphaQuality', 'webpAlphaCompression',
      'webpAlphaFilter', 'webpFilterStrength', 'webpFilterSharpness', 'webpAutoFilter']],
  ['lossy WebP PSNR', {
    format: 'webp', webpMode: 'lossy', webpGoal: 'psnr', webpAutoFilter: true, webpAlphaCompression: 'none',
  }, ['webpMode', 'webpGoal', 'webpPsnr', 'webpEffort', 'webpAlphaQuality', 'webpAlphaCompression',
    'webpAutoFilter', 'webpPasses']],
  ['lossy WebP size', { format: 'webp', webpMode: 'lossy', webpGoal: 'size' },
    ['webpMode', 'webpGoal', 'targetSize', 'webpEffort', 'webpAlphaQuality', 'webpAlphaCompression',
      'webpAlphaFilter', 'webpFilterStrength', 'webpFilterSharpness', 'webpAutoFilter', 'webpPasses']],
];

for (const [label, overrides, visibleFields] of visibilityCases) {
  test(label + ' exposes only applicable export controls', () => {
    const settings = { ...makeRecipe().export, ...overrides };
    const visible = Object.keys(exportFields).filter(key => exportFieldVisible(key, settings));
    assert.deepEqual(visible.sort(), [...visibleFields, 'format', 'downloadMode', 'closeAfterExport'].sort());
  });
}
