import assert from 'node:assert/strict';
import test from 'node:test';
import { encode } from '../public/js/images/images.js';
import { makeRecipe } from '../public/js/recipes/recipes.js';

function jpegEncoder(context, resultForQuality) {
  const qualities = [];
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      async convertToBlob({ type, quality }) {
        assert.equal(type, 'image/jpeg');
        const percentage = Math.round(quality * 100);
        qualities.push(percentage);
        return resultForQuality(percentage);
      },
    }),
  };
  context.after(() => { delete globalThis.document; });
  return qualities;
}

const source = { width: 4, height: 4 };
const jpegSettings = { ...makeRecipe().export, format: 'jpeg', jpegGoal: 'size', targetSize: 1 };
const jpeg = size => new Blob([new Uint8Array(size)], { type: 'image/jpeg' });

test('JPEG size target keeps full quality if it already fits', async context => {
  const qualities = jpegEncoder(context, () => jpeg(1024));

  assert.equal((await encode(source, jpegSettings)).size, 1024);
  assert.deepEqual(qualities, [100]);
});

test('JPEG size target returns the highest quality under the limit', async context => {
  const qualities = jpegEncoder(context, quality => jpeg(300 + quality * 10));

  assert.equal((await encode(source, jpegSettings)).size, 1020);
  assert.equal(qualities[0], 100);
  assert.ok(qualities.includes(72));
  assert.ok(qualities.includes(73));
});

test('JPEG size target reports when an encoding attempt returns another format', async context => {
  jpegEncoder(context, quality => quality === 100 ? jpeg(1025) : new Blob([], { type: 'image/png' }));
  await assert.rejects(encode(source, jpegSettings), /JPEG encoding failed/);
});

test('JPEG size target reports when even minimum quality exceeds the budget', async context => {
  const qualities = jpegEncoder(context, () => jpeg(1025));

  await assert.rejects(encode(source, jpegSettings), /could not fit within 1 KiB/);
  assert.ok(qualities.includes(1));
});
