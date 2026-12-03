import assert from 'node:assert/strict';
import test from 'node:test';
import { fitsCanvas, validateCanvasSize } from '../public/js/images/canvas.js';
import { extractionKey, isAnimated, runRecipe } from '../public/js/images/images.js';
import { makeStep } from '../public/js/recipes/recipes.js';

test('canvas checks both axis and area limits without allocating a surface', () => {
  for (const size of [[1, 1], [16384, 1024], [1024, 16384], [4096, 4096]]) {
    assert.equal(fitsCanvas(...size), true);
    assert.doesNotThrow(() => validateCanvasSize(...size));
  }
  for (const size of [[0, 1], [1, -1], [16385, 1], [1, 16385], [4096, 4097]]) {
    assert.equal(fitsCanvas(...size), false);
    assert.throws(() => validateCanvasSize(...size), /working canvas limit/);
  }
});

test('pipeline skips disabled operations and stops at the requested enabled stage', async () => {
  const source = { width: 3, height: 2 };
  const disabled = makeStep('watermark', {}, false);
  const identity = makeStep('rotate', { rotation: '0' });
  const missingWatermark = makeStep('watermark');
  const steps = [disabled, identity, missingWatermark];
  assert.deepEqual(await runRecipe(source, steps, new Map(), { stopAt: identity.id }), {
    outputs: [{ image: source, part: null }], issues: [],
  });
  assert.deepEqual(await runRecipe(source, steps, new Map()), {
    outputs: [], issues: [{ part: null, type: 'watermark', message: 'Choose a watermark image in the Watermark step.' }],
  });
});

test('pipeline propagates cancellation instead of reporting a failed operation', async () => {
  const controller = new AbortController();
  const reason = new Error('Cancel pipeline');
  const result = runRecipe({ width: 1, height: 1 }, [makeStep('rotate')], new Map(), { signal: controller.signal });
  controller.abort(reason);

  await assert.rejects(result, error => error === reason);
});

test('pipeline distinguishes missing, skipped, and stale selections', async () => {
  const source = { width: 10, height: 10 };
  const extract = makeStep('extract');
  const rotate = makeStep('rotate', { rotation: '0' });
  const shape = { tool: 'rectangle', x: 0, y: 0, width: 5, height: 5 };
  const oldKey = extractionKey([extract], extract.id);
  const cases = [
    [undefined, 'Needs selections'],
    [{ shapes: [shape], skipped: true, key: oldKey }, 'Skipped'],
    [{ shapes: [shape], key: oldKey }, 'Review selections'],
  ];
  for (const [selection, status] of cases) {
    const selections = new Map([[extract.id, selection]]);
    assert.deepEqual(await runRecipe(source, [rotate, extract], selections), { outputs: [], issues: [], status });
  }
});

const bytes = (...values) => Uint8Array.of(...values);

test('animation detection reads the extended WebP animation flag', async () => {
  const header = ['RIFF', bytes(0, 0, 0, 0), 'WEBPVP8X', bytes(10, 0, 0, 0)];
  assert.equal(await isAnimated(new Blob([...header, bytes(2)])), true);
  assert.equal(await isAnimated(new Blob([...header, bytes(16)])), false);
  assert.equal(await isAnimated(new Blob(['RIFF', bytes(0, 0, 0, 0), 'WEBPVP8 '])), false);
});

test('animation detection finds APNG control chunks before image data', async () => {
  const signature = bytes(137, 80, 78, 71, 13, 10, 26, 10);
  const chunk = tag => [bytes(0, 0, 0, 0), tag, bytes(0, 0, 0, 0)];
  assert.equal(await isAnimated(new Blob([signature, ...chunk('IHDR'), ...chunk('acTL')])), true);
  assert.equal(await isAnimated(new Blob([signature, ...chunk('IDAT'), ...chunk('acTL')])), false);
  assert.equal(await isAnimated(new Blob([signature, bytes(0, 0, 0)])), false);
});

test('animation detection counts GIF image blocks and ignores extension data', async () => {
  const header = ['GIF89a', bytes(1, 0, 1, 0, 128, 0, 0), bytes(0, 0, 0, 255, 255, 255)];
  const extension = bytes(0x21, 0xfe, 2, 0x2c, 0x2c, 0);
  const frame = bytes(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0);
  const trailer = bytes(0x3b);
  assert.equal(await isAnimated(new Blob([...header, extension, frame, trailer])), false);
  assert.equal(await isAnimated(new Blob([...header, extension, frame, frame, trailer])), true);
  assert.equal(await isAnimated(new Blob([...header, frame, bytes(0x2c)])), false);
  assert.equal(await isAnimated(new Blob([''])), false);
});
