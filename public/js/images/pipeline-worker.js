import { canvas, decode, encode, exportSurface, runRecipe } from './images.js';
import { context, maxCanvasPixels } from './canvas.js';

/** @typedef {import('./canvas.js').Surface} Surface */
/** @typedef {import('./pipeline.js').ImageJob} ImageJob */
/** @typedef {import('./pipeline.js').ImageResults} ImageResults */
/** @typedef {import('./pipeline.js').WorkerRequest} WorkerRequest */

const workerScope = /** @type {DedicatedWorkerGlobalScope} */ (/** @type {unknown} */ (self));
/** @type {Map<number, AbortController>} */
const requests = new Map();
/** @type {Map<number, {resolve: (bitmap: ImageBitmap) => void, reject: (error: Error) => void}>} */
const decodeFallbacks = new Map();
let queue = Promise.resolve();

workerScope.onmessage = (/** @type {MessageEvent<WorkerRequest>} */ { data }) => {
  const { id, job } = data;
  if (data.fallback) {
    const waiting = decodeFallbacks.get(id);
    if (!waiting) {
      data.bitmap?.close();
    } else if (data.bitmap) {
      waiting.resolve(data.bitmap);
    } else {
      waiting.reject(new Error(data.error));
    }
    return;
  }
  if (!job) {
    requests.get(id)?.abort();
    decodeFallbacks.get(id)?.reject(new DOMException('The operation was aborted.', 'AbortError'));
    return;
  }

  const controller = new AbortController();
  requests.set(id, controller);
  queue = queue.then(async () => {
    const { signal } = controller;
    const bitmaps = new Map();
    /** @param {Blob} file */
    const decodeFile = file => decode(file, source => recoverBitmap(id, source, signal));
    try {
      signal.throwIfAborted();
      const result = await processJob(job, signal, bitmaps, decodeFile);
      signal.throwIfAborted();
      workerScope.postMessage({ id, result }, [...bitmaps.values()]);
    } catch (error) {
      for (const bitmap of bitmaps.values()) bitmap.close();
      workerScope.postMessage({ id, error: error instanceof Error ? error.message : String(error),
        sourceError: error instanceof Error && 'sourceError' in error && error.sourceError === true });
    } finally {
      requests.delete(id);
    }
  });
};

/** @param {number} id @param {Blob} file @param {AbortSignal} signal @returns {Promise<ImageBitmap>} */
async function recoverBitmap(id, file, signal) {
  signal.throwIfAborted();
  try {
    return await new Promise((resolve, reject) => {
      decodeFallbacks.set(id, { resolve, reject });
      workerScope.postMessage({ id, decodeWithImage: file });
    });
  } finally {
    decodeFallbacks.delete(id);
  }
}

/**
 * @param {ImageJob} job
 * @param {AbortSignal} signal
 * @param {Map<Surface, ImageBitmap>} bitmaps
 * @param {(file: Blob) => Promise<Surface>} decodeFile
 * @returns {Promise<ImageResults[keyof ImageResults]>}
 */
async function processJob(job, signal, bitmaps, decodeFile) {
  const { kind } = job;
  if (kind === 'encode') {
    const surface = canvas(job.image.width, job.image.height);
    try {
      context(surface).drawImage(job.image, 0, 0);
    } finally {
      job.image.close();
    }
    return encode(surface, job.exportSettings);
  }

  let original;
  try {
    original = await decodeFile(job.file);
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { sourceError: true });
  }
  signal.throwIfAborted();
  if (kind === 'validate') return null;
  const { exportSettings } = job;

  const steps = [];
  for (const step of job.steps) {
    signal.throwIfAborted();
    if (step.enabled && step.watermark?.file) {
      const image = await decodeFile(step.watermark.file);
      steps.push({ ...step, watermark: { ...step.watermark, image } });
    } else {
      steps.push(step);
    }
    if (step.enabled && step.id === job.stopAt) break;
  }
  const result = await runRecipe(original, steps, job.selections, {
    stopAt: job.stopAt,
    signal,
    previewPixelBudget: kind === 'preview' ? 2 * maxCanvasPixels : undefined,
  });
  signal.throwIfAborted();
  if (kind === 'export') {
    const outputs = [];
    let remainingBytes = job.outputByteLimit ?? Infinity;
    for (const { image, part } of result.outputs) {
      let blob;
      try {
        blob = await encode(image, job.exportSettings);
      } catch (error) {
        outputs.push({ part, error: error instanceof Error ? error.message : String(error) });
      }
      signal.throwIfAborted();
      if (!blob) continue;
      if (blob.size > remainingBytes) return { byteLimitExceeded: true };
      remainingBytes -= blob.size;
      outputs.push({ part, blob });
    }
    return { ...result, outputs };
  }

  // Identity steps can share the original surface. Transfer it only once.
  /** @param {Surface} surface */
  const bitmapFor = surface => {
    let bitmap = bitmaps.get(surface);
    if (!bitmap) {
      if (!('transferToImageBitmap' in surface)) throw new Error('The image worker requires OffscreenCanvas.');
      bitmap = surface.transferToImageBitmap();
      bitmaps.set(surface, bitmap);
    }
    return bitmap;
  };
  const outputs = result.outputs.map(({ image, part }) => ({
    part,
    image: bitmapFor(exportSettings ? exportSurface(image, exportSettings) : image),
  }));
  return { ...result, outputs, original: job.includeOriginal && outputs.length ? bitmapFor(original) : undefined };
}
