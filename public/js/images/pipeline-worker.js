import { canvas, decode, encode, exportSurface, runRecipe } from './images.js';

const requests = new Map();
const decodeFallbacks = new Map();
let queue = Promise.resolve();

self.onmessage = ({ data }) => {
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
    const decodeFile = file => decode(file, source => recoverBitmap(id, source, signal));
    try {
      signal.throwIfAborted();
      const result = await processJob(job, signal, bitmaps, decodeFile);
      signal.throwIfAborted();
      self.postMessage({ id, result }, [...bitmaps.values()]);
    } catch (error) {
      for (const bitmap of bitmaps.values()) bitmap.close();
      self.postMessage({ id, error: error.message, sourceError: error.sourceError });
    } finally {
      requests.delete(id);
    }
  });
};

async function recoverBitmap(id, file, signal) {
  signal.throwIfAborted();
  try {
    return await new Promise((resolve, reject) => {
      decodeFallbacks.set(id, { resolve, reject });
      self.postMessage({ id, decodeWithImage: file });
    });
  } finally {
    decodeFallbacks.delete(id);
  }
}

async function processJob(job, signal, bitmaps, decodeFile) {
  const { kind, file, exportSettings } = job;
  if (kind === 'encode') {
    const surface = canvas(job.image.width, job.image.height);
    try {
      surface.getContext('2d').drawImage(job.image, 0, 0);
    } finally {
      job.image.close();
    }
    return encode(surface, exportSettings);
  }

  let original;
  try {
    original = await decodeFile(file);
  } catch (error) {
    error.sourceError = true;
    throw error;
  }
  signal.throwIfAborted();
  if (kind === 'validate') return null;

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
  const result = await runRecipe(original, steps, job.selections, { stopAt: job.stopAt, signal });
  signal.throwIfAborted();
  if (kind === 'export') {
    const outputs = [];
    for (const { image, part } of result.outputs) {
      try {
        outputs.push({ part, blob: await encode(image, exportSettings) });
      } catch (error) {
        outputs.push({ part, error: error.message });
      }
      signal.throwIfAborted();
    }
    return { ...result, outputs };
  }

  // Identity steps can share the original surface. Transfer it only once.
  const bitmapFor = surface => {
    if (!bitmaps.has(surface)) bitmaps.set(surface, surface.transferToImageBitmap());
    return bitmaps.get(surface);
  };
  const outputs = result.outputs.map(({ image, part }) => ({
    part,
    image: bitmapFor(exportSettings ? exportSurface(image, exportSettings) : image),
  }));
  return { ...result, outputs, original: job.includeOriginal && outputs.length ? bitmapFor(original) : undefined };
}
