import { decodeWithImageElement } from './images.js';

let worker;
let nextRequestId = 0;
const pending = new Map();

export function releaseImages(result) {
  if (!result?.outputs) return;
  const images = new Set([result.original, ...result.outputs.map(output => output.image)]);
  for (const image of images) image?.close();
}

function startWorker() {
  const instance = new Worker(new URL('./pipeline-worker.js', import.meta.url), { type: 'module' });
  instance.onmessage = ({ data }) => {
    if (data.decodeWithImage) {
      void sendDecodedBitmap(instance, data.id, data.decodeWithImage);
      return;
    }
    const request = pending.get(data.id);
    if (!request) {
      releaseImages(data.result);
      return;
    }
    if (data.error !== undefined) {
      const error = new Error(data.error);
      error.sourceError = data.sourceError;
      request.reject(error);
    } else {
      request.resolve(data.result);
    }
  };
  const fail = () => {
    if (worker !== instance) return;
    instance.terminate();
    worker = undefined;
    for (const request of pending.values()) request.reject(new Error('The image worker stopped unexpectedly.'));
  };
  instance.onerror = fail;
  instance.onmessageerror = fail;
  return instance;
}

// Some formats are available to an HTML image element but fail in createImageBitmap.
async function sendDecodedBitmap(instance, id, file) {
  if (!pending.has(id)) return;
  try {
    const surface = await decodeWithImageElement(file);
    const bitmap = await createImageBitmap(surface);
    if (pending.has(id)) {
      instance.postMessage({ id, fallback: true, bitmap }, [bitmap]);
    } else {
      bitmap.close();
    }
  } catch (error) {
    if (pending.has(id)) instance.postMessage({ id, fallback: true, error: error.message });
  }
}

export async function processImage(job, signal) {
  signal?.throwIfAborted();
  const instance = worker ??= startWorker();
  const id = ++nextRequestId;
  return new Promise((resolve, reject) => {
    const finish = (settle, value) => {
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
      settle(value);
    };
    const abort = () => {
      instance.postMessage({ id });
      finish(reject, signal.reason);
    };
    pending.set(id, {
      resolve: result => finish(resolve, result),
      reject: error => finish(reject, error),
    });
    signal?.addEventListener('abort', abort, { once: true });
    try {
      instance.postMessage({ id, job });
    } catch (error) {
      finish(reject, error);
    }
  });
}

