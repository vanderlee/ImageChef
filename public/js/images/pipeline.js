import { decodeWithImageElement } from './images.js';

/**
 * @typedef {import('../recipes/recipes.js').ExportSettings} ExportSettings
 * @typedef {{steps: import('../recipes/recipes.js').RecipeStep[], selections: Map<string, import('./images.js').Selection>, stopAt?: string}} RecipeJob
 * @typedef {RecipeJob & {kind: 'preview', includeOriginal?: boolean, exportSettings?: ExportSettings}} PreviewJob
 * @typedef {RecipeJob & {kind: 'export', exportSettings: ExportSettings, outputByteLimit?: number}} ExportJob
 * @typedef {{kind: 'encode', image: ImageBitmap, exportSettings: ExportSettings}} EncodeJob
 * @typedef {{kind: 'validate', file: Blob} | EncodeJob | ((PreviewJob | ExportJob) & {file: Blob})} ImageJob
 * @typedef {{part: number | null, image: ImageBitmap}} PreviewPart
 * @typedef {{issues: import('./images.js').ImageIssue[], status?: string | null}} RecipeResult
 * @typedef {RecipeResult & {outputs: PreviewPart[], original?: ImageBitmap}} PreviewResult
 * @typedef {{part: number | null} & ({blob: Blob, error?: undefined} | {error: string, blob?: undefined})} EncodedPart
 * @typedef {{byteLimitExceeded: true} | (RecipeResult & {outputs: EncodedPart[], byteLimitExceeded?: false})} ExportResult
 * @typedef {{preview: PreviewResult, export: ExportResult, encode: Blob, validate: null}} ImageResults
 * @typedef {{id: number, job?: ImageJob, fallback?: boolean, bitmap?: ImageBitmap, error?: string}} WorkerRequest
 * @typedef {{id: number, result?: ImageResults[keyof ImageResults], error?: string, sourceError?: boolean, decodeWithImage?: Blob}} WorkerReply
 */

/** @type {Worker | undefined} */
let worker;
let nextRequestId = 0;
/** @type {Map<number, {resolve: (result?: ImageResults[keyof ImageResults]) => void, reject: (error: unknown) => void}>} */
const pending = new Map();

/** @param {ImageResults[keyof ImageResults] | undefined} result */
export function releaseImages(result) {
  if (!result || !('outputs' in result)) return;
  const images = new Set([
    'original' in result ? result.original : undefined,
    ...result.outputs.map(output => 'image' in output ? output.image : undefined),
  ]);
  for (const image of images) image?.close();
}

function startWorker() {
  const instance = new Worker(new URL('./pipeline-worker.js', import.meta.url), { type: 'module' });
  instance.onmessage = (/** @type {MessageEvent<WorkerReply>} */ { data }) => {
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
      const error = Object.assign(new Error(data.error), { sourceError: data.sourceError });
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
/** @param {Worker} instance @param {number} id @param {Blob} file */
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
    if (pending.has(id)) instance.postMessage({ id, fallback: true, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * @template {ImageJob} Job
 * @param {Job} job
 * @param {AbortSignal} [signal]
 * @returns {Promise<ImageResults[Job['kind']]>}
 */
export async function processImage(job, signal) {
  signal?.throwIfAborted();
  const instance = worker ??= startWorker();
  const id = ++nextRequestId;
  return new Promise((resolve, reject) => {
    /**
     * @template Value
     * @param {(value: Value) => void} settle
     * @param {Value} value
     */
    const finish = (settle, value) => {
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
      settle(value);
    };
    const abort = () => {
      instance.postMessage({ id });
      finish(reject, signal?.reason);
    };
    pending.set(id, {
      // The worker routes the reply by request ID and uses the same job discriminant.
      resolve: result => finish(resolve, /** @type {ImageResults[Job['kind']]} */ (result)),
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

