import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { makeRecipe, makeStep, serializeRecipe } from '../../public/js/recipes/recipes.js';

async function importRecipe(page, recipe) {
  await page.locator('#recipe-file').setInputFiles({
    name: 'recipe.json', mimeType: 'application/json', buffer: Buffer.from(serializeRecipe(recipe)),
  });
  await expect(page.locator('#notice')).toHaveText('Recipe imported.');
}

async function sampleImage(page, name = 'sample.png') {
  const data = await page.evaluate(() => {
    const surface = new OffscreenCanvas(48, 32);
    const drawing = surface.getContext('2d');
    drawing.fillStyle = '#ff0000';
    drawing.fillRect(0, 0, 24, 32);
    drawing.fillStyle = '#0000ff';
    drawing.fillRect(24, 0, 24, 32);
    return surface.convertToBlob().then(blob => blob.arrayBuffer()).then(buffer => Array.from(new Uint8Array(buffer)));
  });
  return { name, mimeType: 'image/png', buffer: Buffer.from(data) };
}

async function canvasPixels(locator) {
  return locator.evaluate(surface => ({
    width: surface.width,
    height: surface.height,
    pixels: Array.from(surface.getContext('2d').getImageData(0, 0, surface.width, surface.height).data),
  }));
}

async function downloadedPixels(page, download) {
  const file = await readFile(await download.path());
  return page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    try {
      const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
      const drawing = surface.getContext('2d');
      drawing.drawImage(bitmap, 0, 0);
      return {
        width: bitmap.width,
        height: bitmap.height,
        pixels: Array.from(drawing.getImageData(0, 0, bitmap.width, bitmap.height).data),
      };
    } finally {
      bitmap.close();
    }
  }, [...file]);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#preview-view option').first()).toHaveText('Final result');
  await page.locator('#auto-download').click();
  await expect(page.locator('#auto-download')).toHaveAttribute('aria-checked', 'false');
});

test('rotate step preview matches the downloaded PNG and auto-close keeps only the last image open', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Quarter turn';
  recipe.steps = [makeStep('rotate', { rotation: '90' }), makeStep('flip', { horizontal: true }, false)];
  await importRecipe(page, recipe);
  const autoClose = page.getByRole('switch', { name: 'Auto-close images' });
  await autoClose.click();
  await expect(autoClose).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#input-list')).toBeHidden();
  await page.locator('#files').setInputFiles(await sampleImage(page));
  const stageSelector = page.locator('#preview-view');
  await expect(stageSelector.locator('option')).toHaveText(['Final result', 'Original input', '1 · Rotate']);
  await stageSelector.selectOption({ label: '1 · Rotate' });
  const preview = page.locator('#preview-stage .comparison-layer.after canvas');
  await expect(preview).toHaveAttribute('aria-label', '1 · Rotate');
  const rotated = await canvasPixels(preview);
  expect([rotated.width, rotated.height]).toEqual([32, 48]);
  expect(rotated.pixels.slice(0, 4)).toEqual([255, 0, 0, 255]);
  expect(rotated.pixels.slice(-4)).toEqual([0, 0, 255, 255]);

  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export').click()]);
  expect(download.suggestedFilename()).toBe('sample.png');
  expect(await downloadedPixels(page, download)).toEqual(rotated);
  await expect(page.locator('#export')).toBeEnabled();
});

test('Delete closes the focused image and moves focus to the remaining image or Open images', async ({ page }) => {
  const first = await sampleImage(page, 'first.png');
  await page.locator('#files').setInputFiles([first, { ...first, name: 'second.png' }]);
  const firstTab = page.getByRole('button', { name: 'first.png', exact: true });
  const secondTab = page.getByRole('button', { name: 'second.png', exact: true });

  await firstTab.focus();
  await page.keyboard.down('Delete');
  await expect(firstTab).toHaveCount(0);
  await expect(secondTab).toBeFocused();
  await expect(secondTab).toHaveAttribute('aria-current', 'true');
  await page.keyboard.down('Delete');
  await expect(secondTab).toBeFocused();
  await page.keyboard.up('Delete');

  await secondTab.press('Delete');
  await expect(secondTab).toHaveCount(0);
  await expect(page.locator('#open-images')).toBeFocused();
});

test('auto-close hides image tabs, keeps only the last image open, and persists with the draft', async ({ page }) => {
  const autoClose = page.getByRole('switch', { name: 'Auto-close images' });
  const picker = page.locator('#files');
  const inputList = page.locator('#input-list');
  const opened = page.locator('#input-list [data-action="choose"]');
  const first = await sampleImage(page, 'first.png');
  const second = { ...first, name: 'second.png' };
  const last = { ...first, name: 'last.png' };

  await expect(autoClose).toHaveAttribute('aria-checked', 'false');
  await expect(inputList).toBeVisible();
  await picker.setInputFiles([first, second]);
  await expect(opened).toHaveText(['first.png', 'second.png']);
  await autoClose.click();
  await expect(autoClose).toHaveAttribute('aria-checked', 'true');
  await expect(inputList).toBeHidden();
  await expect(opened).toHaveCount(0);
  await picker.setInputFiles([first, last]);
  await picker.setInputFiles(second);

  await page.reload();
  await expect(autoClose).toHaveAttribute('aria-checked', 'true');
  await expect(inputList).toBeHidden();
  await autoClose.click();
  await expect(inputList).toBeVisible();
  await expect(opened).toHaveCount(0);
});

test('Clip keeps independent side amounts and exports the step preview', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.steps = [makeStep('clip', { top: 5, right: 25, bottom: 0, left: 10 })];
  await importRecipe(page, recipe);
  await page.getByRole('button', { name: 'Clip', exact: true }).click();
  await page.getByLabel('Clip unit').selectOption('percentage');
  await expect(page.getByLabel('Right', { exact: true })).toHaveValue('25');
  const top = page.getByLabel('Top', { exact: true });
  await top.fill('12.5');
  await top.press('Tab');
  await page.locator('#files').setInputFiles(await sampleImage(page));
  await page.locator('#preview-view').selectOption({ index: 2 });
  const preview = page.locator('#preview-stage .comparison-layer.after canvas');
  await expect(preview).toHaveAttribute('width', '31');
  await expect(preview).toHaveAttribute('height', '28');
  const clipped = await canvasPixels(preview);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export').click()]);
  expect(await downloadedPixels(page, download)).toEqual(clipped);
});

test('saved extraction can be reviewed after reframing and exported with a skipped file', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Selected pieces';
  recipe.steps = [makeStep('rotate'), makeStep('extract')];
  await importRecipe(page, recipe);
  const source = await sampleImage(page);
  await page.locator('#files').setInputFiles([source, { ...source, name: 'skip.png' }]);
  await expect(page.locator('#preview-stage')).toContainText('Needs selections');
  await page.getByRole('button', { name: 'Open extraction canvas' }).click();
  const editor = page.locator('#extract-canvas');
  await expect(editor).toBeVisible();
  const bounds = await editor.boundingBox();
  await page.mouse.move(bounds.x + 4, bounds.y + 4);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 20, bounds.y + 20);
  await page.mouse.up();
  await page.locator('#save-next').click();
  await expect(page.locator('#extract-file')).toContainText('skip.png');
  await page.locator('#skip-image').click();

  await page.locator('#input-list').getByRole('button', { name: 'sample.png', exact: true }).click();
  const preview = page.locator('#preview-stage .comparison-layer.after canvas');
  await expect(preview).toHaveAttribute('width', '16');
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  await page.getByLabel('Clockwise rotation').selectOption('180');
  await expect(page.locator('#preview-stage')).toContainText('Review selections');
  await page.getByRole('button', { name: 'Open extraction canvas' }).click();
  await expect(page.locator('#shape-list')).toContainText('Remove part 1');
  await page.locator('#save-shapes').click();
  await expect(preview).toHaveAttribute('width', '16');
  const part = await canvasPixels(preview);
  expect(part.pixels.slice(0, 4)).toEqual([0, 0, 255, 255]);

  await page.locator('#export').click();
  await expect(page.locator('#included-files')).toHaveText('sample-part-1.png');
  await expect(page.locator('#export-issues')).toContainText('skip.png');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download-ready').click()]);
  expect(download.suggestedFilename()).toBe('sample-part-1.png');
  expect(await downloadedPixels(page, download)).toEqual(part);

  await page.reload();
  await expect(page.locator('#recipe-name')).toHaveValue(recipe.name);
  await expect(page.locator('#export')).toBeDisabled();
  await page.locator('#files').setInputFiles(source);
  await expect(page.locator('#preview-stage')).toContainText('Needs selections');
});

test('legacy draft migrates, can be saved, and survives library reload and deletion', async ({ page }) => {
  const legacy = {
    ...JSON.parse(serializeRecipe(makeRecipe())),
    version: 1,
    name: 'Legacy cleanup',
    steps: [{ type: 'cleanup', enabled: true, settings: { threshold: 25 } }],
    autoDownload: false,
  };
  await page.evaluate(draft => localStorage.setItem('imagechef.recipe.v1', JSON.stringify(draft)), legacy);
  await page.reload();
  await expect(page.locator('#recipe-name')).toHaveValue(legacy.name);
  await expect(page.locator('#steps > li')).toHaveCount(2);
  await page.locator('#save-recipe').click();
  await expect(page.locator('#notice')).toHaveText('Recipe saved.');
  await page.locator('#blank-recipe').click();
  await page.reload();

  await page.locator('#recipe-search').fill(legacy.name);
  await page.locator('#recipe-library').getByRole('button', { name: legacy.name, exact: true }).click();
  await expect(page.locator('#steps > li')).toHaveCount(2);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-recipe').click()]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(exported.version).toBe(2);
  expect(exported.steps.map(step => step.type)).toEqual(['clearAlpha', 'trim']);

  await page.getByRole('button', { name: 'Delete ' + legacy.name }).click();
  await page.locator('#confirm-removal').click();
  await expect(page.getByRole('button', { name: 'Delete ' + legacy.name })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#saved-recipes')).toBeEmpty();
});

test('invalid recipe import keeps the active draft', async ({ page }) => {
  await page.locator('#recipe-name').fill('Keep this draft');
  await page.locator('#recipe-file').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"version":99}'),
  });
  await expect(page.locator('#notice')).toContainText('Unsupported recipe version');
  await expect(page.locator('#recipe-name')).toHaveValue('Keep this draft');
  await page.reload();
  await expect(page.locator('#recipe-name')).toHaveValue('Keep this draft');
});

test('batch export downloads individual files by default', async ({ page }) => {
  await importRecipe(page, makeRecipe());
  await expect(page.getByLabel('Download as')).toHaveValue('individual');
  const source = await sampleImage(page);
  await page.locator('#files').setInputFiles([source, { ...source, name: 'other.png' }]);
  const downloads = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await page.locator('#export').click();
  await expect.poll(() => downloads.sort()).toEqual(['other.png', 'sample.png']);
});

test('ZIP mode packages even a single image', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Single';
  await importRecipe(page, recipe);
  await page.getByLabel('Download as').selectOption('zip');
  await page.locator('#files').setInputFiles(await sampleImage(page));
  const download = page.waitForEvent('download');
  await page.locator('#export').click();
  expect((await download).suggestedFilename()).toBe('Single.zip');
});

test('automatic batch export downloads a ZIP with unique entries for duplicate input names', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Batch output';
  recipe.export.downloadMode = 'zip';
  await importRecipe(page, recipe);
  await page.locator('#auto-download').click();
  await expect(page.locator('#auto-download')).toHaveAttribute('aria-checked', 'true');
  const source = await sampleImage(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#files').setInputFiles([source, { ...source, name: 'SAMPLE.png' }]),
  ]);
  expect(download.suggestedFilename()).toBe('Batch output.zip');
  await expect(page.locator('#batch-feedback')).toHaveText('Exported 2 images.');
  const archive = await readFile(await download.path());
  const footer = archive.length - 22;
  expect(archive.readUInt32LE(footer)).toBe(0x06054b50);
  expect(archive.readUInt16LE(footer + 10)).toBe(2);
  const firstEntry = archive.readUInt32LE(footer + 16);
  const firstNameSize = archive.readUInt16LE(firstEntry + 28);
  const secondEntry = firstEntry + 46 + firstNameSize;
  const secondNameSize = archive.readUInt16LE(secondEntry + 28);
  expect(archive.toString('utf8', firstEntry + 46, secondEntry)).toBe('sample.png');
  expect(archive.toString('utf8', secondEntry + 46, secondEntry + 46 + secondNameSize)).toBe('SAMPLE-2.png');
});

test('step search, toggling, and removal update the saved draft and preview choices', async ({ page }) => {
  await page.locator('#blank-recipe').click();
  await page.locator('#add-step').click();
  await page.getByRole('searchbox', { name: 'Search steps' }).fill('rotate');
  await page.locator('#operations').getByRole('button', { name: /Rotate/ }).click();
  await page.getByLabel('Clockwise rotation').selectOption('270');
  await expect(page.locator('#preview-view option')).toHaveText(['Final result', 'Original input', '1 · Rotate']);
  await page.getByRole('button', { name: 'Enable Rotate' }).click();
  await expect(page.locator('#preview-view option')).toHaveText(['Final result', 'Original input']);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Enable Rotate' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  await expect(page.getByLabel('Clockwise rotation')).toHaveValue('270');
  await page.getByRole('button', { name: 'Remove Rotate' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('#steps > li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove Rotate' }).click();
  await page.locator('#confirm-removal').click();
  await expect(page.locator('#steps > li')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#steps > li')).toHaveCount(0);
});

test('saving a custom recipe with a shared name asks before overwriting', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Shared name';
  recipe.description = 'Imported original';
  await importRecipe(page, recipe);
  await page.locator('#recipe-description').fill('Edited copy');

  const saved = page.locator('#saved-recipes .saved-recipe');
  const confirmation = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss();
    expect(dialog.message()).toContain('Shared name');
  });
  await Promise.all([confirmation, page.locator('#save-recipe').click()]);
  await expect(saved).toHaveCount(1);
  await expect(saved).toHaveAttribute('title', 'Imported original');
  await expect(page.locator('#recipe-description')).toHaveValue('Edited copy');

  const overwrite = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await Promise.all([overwrite, page.locator('#save-recipe').click()]);
  await expect(page.locator('#notice')).toHaveText('Recipe saved.');
  await page.reload();
  await expect(saved).toHaveCount(1);
  await saved.click();
  await expect(page.locator('#recipe-description')).toHaveValue('Edited copy');
});

test('automatic extraction exports the upload settings and cancels incompatible pending jobs', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Upload settings';
  recipe.steps = [makeStep('extract')];
  await importRecipe(page, recipe);
  await page.locator('#auto-download').click();
  await expect(page.locator('#auto-download')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#files').setInputFiles(await sampleImage(page));
  await expect(page.locator('#batch-feedback')).toContainText('Upload settings (PNG)');
  await page.locator('#export-settings [data-setting="format"]').selectOption('jpeg');

  await page.getByRole('button', { name: 'Open extraction canvas' }).click();
  await expect(page.locator('#extract-hint')).toContainText('Saving will export using Upload settings (PNG).');
  const bounds = await page.locator('#extract-canvas').boundingBox();
  await page.mouse.move(bounds.x + 4, bounds.y + 4);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 20, bounds.y + 20);
  await page.mouse.up();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-shapes').click()]);
  expect(download.suggestedFilename()).toBe('sample-part-1.png');

  await page.locator('#files').setInputFiles(await sampleImage(page, 'pending.png'));
  await expect(page.locator('#batch-feedback')).toContainText('Upload settings (JPEG)');
  await page.locator('#blank-recipe').click();
  await expect(page.locator('#batch-feedback')).toContainText('Automatic export cancelled');
});

test('the recipe library migrates entries from the name-keyed store', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Saved before upgrade';
  recipe.description = 'Existing saved recipe';
  await page.evaluate(async entry => {
    await new Promise((resolve, reject) => {
      const removal = indexedDB.deleteDatabase('imagechef.recipe-library');
      removal.onsuccess = resolve;
      removal.onerror = () => reject(removal.error);
    });
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('imagechef.recipe-library', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('recipes', { keyPath: 'name' }).add(entry);
      open.onsuccess = () => {
        open.result.close();
        resolve();
      };
      open.onerror = () => reject(open.error);
    });
  }, { name: recipe.name, source: serializeRecipe(recipe), description: recipe.description });
  await page.reload();
  await page.getByRole('button', { name: recipe.name, exact: true }).click();
  await expect(page.locator('#recipe-description')).toHaveValue(recipe.description);
});

test('automatic batches wait in order and preserve the settings captured when queued', async ({ page }) => {
  const recipe = makeRecipe();
  recipe.name = 'Queued batches';
  recipe.export.downloadMode = 'zip';
  await importRecipe(page, recipe);
  await page.locator('#auto-download').click();
  await expect(page.locator('#auto-download')).toHaveAttribute('aria-checked', 'true');
  const first = await sampleImage(page, 'first.png');
  const second = await sampleImage(page, 'second.png');
  const queued = await sampleImage(page, 'queued.png');

  const { promise: releaseZip, resolve: resumeZip } = Promise.withResolvers();
  await page.route('**/js/export/zip-worker.js', async route => {
    await releaseZip;
    await route.continue();
  });
  const downloads = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  try {
    await page.locator('#files').setInputFiles([first, second]);
    await expect(page.locator('#batch-feedback')).toHaveText(/Preparing ZIP/);
    await page.getByLabel('Download as').selectOption('individual');
    await page.locator('#files').setInputFiles(queued);
    await page.getByLabel('Download as').selectOption('zip');
    await page.locator('#export-settings [data-setting="format"]').selectOption('jpeg');
    expect(downloads).toEqual([]);
  } finally {
    resumeZip();
  }

  await expect.poll(() => downloads).toEqual(['Queued batches.zip', 'queued.png']);
  await expect(page.locator('#batch-feedback')).toHaveText('Exported 1 image.');
});
