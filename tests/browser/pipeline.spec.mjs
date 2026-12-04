import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
});

test('real Canvas applies ordered geometry and reports a limit violation for only the oversized part', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { canvas, extractionKey, runRecipe } = await import('./js/images/images.js');
    const { makeStep } = await import('./js/recipes/recipes.js');
    const source = canvas(4, 2);
    const drawing = source.getContext('2d');
    drawing.fillStyle = '#ff0000';
    drawing.fillRect(0, 0, 2, 2);
    drawing.fillStyle = '#0000ff';
    drawing.fillRect(2, 0, 2, 2);
    const extract = makeStep('extract');
    const steps = [
      makeStep('flip', { horizontal: true }),
      extract,
      makeStep('resize', { mode: 'stretch', units: 'percentage', percentage: 500000, heightPercentage: 100 }),
    ];
    const rectangle = right => ({ tool: 'rectangle', points: [{ x: 0, y: 0 }, { x: right, y: 2 }] });
    const selections = new Map([[extract.id, {
      key: extractionKey(steps, extract.id), shapes: [rectangle(4), rectangle(2)],
    }]]);
    const { outputs, issues } = await runRecipe(source, steps, selections);
    return {
      issues,
      outputs: outputs.map(({ part, image }) => ({
        part, width: image.width, height: image.height,
        firstPixel: Array.from(image.getContext('2d').getImageData(0, 0, 1, 1).data),
      })),
    };
  });
  expect(result.outputs).toEqual([{ part: 2, width: 10000, height: 2, firstPixel: [0, 0, 255, 255] }]);
  expect(result.issues).toEqual([
    { part: 1, type: 'resize', message: 'Image dimensions exceed the working canvas limit.' },
  ]);
});

test('worker routes concurrent jobs, rejects corrupt images, and remains usable after cancellation', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { processImage, releaseImages } = await import('./js/images/pipeline.js');
    async function job(width) {
      const source = new OffscreenCanvas(width, 2);
      source.getContext('2d').fillRect(0, 0, width, 2);
      return { kind: 'preview', file: await source.convertToBlob(), steps: [], selections: new Map(), includeOriginal: true };
    }

    const [first, second] = await Promise.all([job(3), job(8)]);
    const controller = new AbortController();
    const cancelled = processImage(first, controller.signal).catch(error => error.name);
    controller.abort();
    const corrupt = processImage({
      ...first, file: new Blob(['corrupt'], { type: 'image/png' }),
    }).catch(error => ({ sourceError: error.sourceError, message: error.message }));
    const previews = await Promise.all([processImage(first), processImage(second)]);
    try {
      return {
        cancellation: await cancelled,
        corrupt: await corrupt,
        previews: previews.map(({ original, outputs }) => ({
          width: original.width, height: original.height, sharedBitmap: original === outputs[0].image,
        })),
      };
    } finally {
      previews.forEach(releaseImages);
    }
  });
  expect(result).toEqual({
    cancellation: 'AbortError',
    corrupt: { sourceError: true, message: 'This image could not be decoded.' },
    previews: [{ width: 3, height: 2, sharedBitmap: true }, { width: 8, height: 2, sharedBitmap: true }],
  });
});

test('PNG, JPEG, native WebP and bundled WebP encode decoded pixels with the expected alpha', async ({ page }) => {
  const wasmRequests = [];
  page.on('response', response => {
    if (response.url().endsWith('.wasm')) wasmRequests.push(response.headers()['content-type']);
  });
  const result = await page.evaluate(async () => {
    const { canvas, encode } = await import('./js/images/images.js');
    const { makeRecipe } = await import('./js/recipes/recipes.js');
    const image = canvas(16, 8);
    const drawing = image.getContext('2d');
    drawing.fillStyle = '#ff0000';
    drawing.fillRect(0, 0, 8, 8);
    const cases = [
      ['transparent PNG', { format: 'png' }],
      ['flattened PNG', { format: 'png', pngFlatten: true, pngBackground: '#00ff00' }],
      ['JPEG', { format: 'jpeg', background: '#ffffff' }],
      ['native WebP', { format: 'webp' }],
      ['lossless WebP', { format: 'webp', webpMode: 'lossless' }],
      ['fallback WebP', { format: 'webp' }],
    ];
    const results = [];
    for (const [label, overrides] of cases) {
      if (label === 'fallback WebP') {
        const nativeToBlob = image.toBlob.bind(image);
        image.toBlob = callback => nativeToBlob(callback, 'image/png');
      }
      const blob = await encode(image, { ...makeRecipe().export, ...overrides });
      const bitmap = await createImageBitmap(blob);
      try {
        const decoded = canvas(bitmap.width, bitmap.height);
        const pixels = decoded.getContext('2d');
        pixels.drawImage(bitmap, 0, 0);
        results.push({
          label, type: blob.type, dimensions: [bitmap.width, bitmap.height],
          opaque: Array.from(pixels.getImageData(2, 2, 1, 1).data),
          empty: Array.from(pixels.getImageData(13, 2, 1, 1).data),
        });
      } finally {
        bitmap.close();
      }
    }
    return results;
  });
  for (const { label, type, dimensions, opaque, empty } of result) {
    expect(dimensions, label).toEqual([16, 8]);
    expect(type, label).toBe(label.endsWith('PNG') ? 'image/png' : label === 'JPEG' ? 'image/jpeg' : 'image/webp');
    expect(opaque[0], label).toBeGreaterThan(220);
    expect(opaque[3], label).toBe(255);
    if (label === 'flattened PNG') expect(empty).toEqual([0, 255, 0, 255]);
    else if (label === 'JPEG') expect(empty.every(channel => channel > 235)).toBe(true);
    else expect(empty).toEqual([0, 0, 0, 0]);
    if (label === 'lossless WebP') expect(opaque).toEqual([255, 0, 0, 255]);
  }
  expect(wasmRequests).toEqual(['application/wasm']);
});

test('multipart previews limit retained pixels and report omitted parts without affecting export', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { extractionKey } = await import('./js/images/images.js');
    const { processImage, releaseImages } = await import('./js/images/pipeline.js');
    const { makeRecipe, makeStep } = await import('./js/recipes/recipes.js');
    const source = new OffscreenCanvas(4096, 3072);
    source.getContext('2d').fillRect(0, 0, 20, 20);
    const file = await source.convertToBlob();
    const extract = makeStep('extract');
    const steps = [extract];
    const shape = { tool: 'rectangle', points: [{ x: 0, y: 0 }, { x: 4096, y: 3072 }] };
    const selections = new Map([[extract.id, {
      shapes: [shape, shape, shape], key: extractionKey(steps, extract.id),
    }]]);
    const preview = await processImage({ kind: 'preview', file, steps, selections });
    const previewParts = preview.outputs.map(output => output.part);
    releaseImages(preview);
    const exportJob = { kind: 'export', file, steps, selections, exportSettings: makeRecipe().export };
    const exported = await processImage(exportJob);
    const limited = await processImage({ ...exportJob, outputByteLimit: exported.outputs[0].blob.size });
    return {
      previewParts,
      issues: preview.issues,
      exportParts: exported.outputs.filter(output => output.blob).map(output => output.part),
      limited,
    };
  });
  expect(result.previewParts).toEqual([1, 2]);
  expect(result.issues).toEqual([expect.objectContaining({ part: 3, message: expect.stringContaining('preview pixel budget') })]);
  expect(result.exportParts).toEqual([1, 2, 3]);
  expect(result.limited).toEqual({ byteLimitExceeded: true });
});

test('ZIP packaging can be cancelled while the browser is responsive, and retried', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { packageZip } = await import('./js/export/downloads.js');
    const controller = new AbortController();
    const largeFile = { name: 'large.png', blob: new Blob([new Uint8Array(64 * 1024 * 1024)]) };
    const processing = packageZip([largeFile], controller.signal);
    setTimeout(() => controller.abort(), 0);
    const cancellation = await processing.then(() => null, error => error.name);
    const archive = await packageZip([{ name: 'small.png', blob: new Blob(['small']) }]);
    return [cancellation, archive.type];
  });
  expect(result).toEqual(['AbortError', 'application/zip']);
});
