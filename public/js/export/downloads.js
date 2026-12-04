/** @typedef {{blob: Blob, name: string}} DownloadFile */

const encoder = new TextEncoder();
const localHeaderSize = 30;
const directoryHeaderSize = 46;
const footerSize = 22;
const zipFieldLimit = 0xffff;
const zipSizeLimit = 0xffffffff;
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

const checksumChunkSize = 1024 * 1024;

/**
 * @param {Blob} blob
 * @param {AbortSignal} [signal]
 */
async function crc32(blob, signal) {
  let crc = 0xffffffff;
  for (let offset = 0; offset < blob.size; offset += checksumChunkSize) {
    signal?.throwIfAborted();
    const chunk = blob.slice(offset, offset + checksumChunkSize);
    const bytes = new Uint8Array(await chunk.arrayBuffer());
    signal?.throwIfAborted();
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @param {number} size
 * @param {[offset: number, value: number, wide?: boolean][]} fields
 */
function zipHeader(size, fields) {
  const view = new DataView(new ArrayBuffer(size));
  for (const [offset, value, wide] of fields) {
    if (wide) view.setUint32(offset, value, true);
    else view.setUint16(offset, value, true);
  }
  return view.buffer;
}

/**
 * @param {DownloadFile[]} files
 * @param {AbortSignal} [signal]
 */
export async function makeZip(files, signal) {
  const entries = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  if (files.length > zipFieldLimit) throw new Error('Too many files for one ZIP archive.');
  for (const { blob, name } of files) {
    signal?.throwIfAborted();
    const filename = encoder.encode(name);
    if (filename.length > zipFieldLimit) throw new Error('A ZIP filename is too long.');

    const size = blob.size;
    const nextOffset = offset + localHeaderSize + filename.length + size;
    const nextDirectorySize = directorySize + directoryHeaderSize + filename.length;
    if (nextOffset + nextDirectorySize + footerSize > zipSizeLimit) {
      throw new Error('Results exceed the 4 GB ZIP limit.');
    }

    const crc = await crc32(blob, signal);
    const local = zipHeader(localHeaderSize, [
      [0, 0x04034b50, true], [4, 20], [6, 0x0800], [12, 0x21], [14, crc, true],
      [18, size, true], [22, size, true], [26, filename.length],
    ]);
    const central = zipHeader(directoryHeaderSize, [
      [0, 0x02014b50, true], [4, 20], [6, 20], [8, 0x0800], [14, 0x21], [16, crc, true],
      [20, size, true], [24, size, true], [28, filename.length], [42, offset, true],
    ]);

    entries.push(local, filename, blob);
    directory.push(central, filename);
    offset = nextOffset;
    directorySize = nextDirectorySize;
  }

  signal?.throwIfAborted();
  const footer = zipHeader(footerSize, [
    [0, 0x06054b50, true], [8, files.length], [10, files.length],
    [12, directorySize, true], [16, offset, true],
  ]);
  return new Blob([...entries, ...directory, footer], { type: 'application/zip' });
}

/**
 * @param {DownloadFile[]} files
 * @param {AbortSignal} [signal]
 * @returns {Promise<Blob>}
 */
export async function packageZip(files, signal) {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./zip-worker.js', import.meta.url), { type: 'module' });
  /** @type {(() => void) | undefined} */
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }) => {
        if (data.error !== undefined) reject(new Error(data.error));
        else resolve(data.archive);
      };
      const fail = () => reject(new Error('The ZIP worker stopped unexpectedly.'));
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage(files);
    });
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}

/** @param {string} name */
export function safeName(name) {
  // eslint-disable-next-line no-control-regex -- Strip control characters from download filenames.
  const result = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/^[. ]+|[. ]+$/g, '');
  const shortened = result.slice(0, 100).replace(/[\uD800-\uDBFF]$/, '').replace(/[. ]+$/, '');
  return shortened || 'image';
}

/**
 * @param {string} filename
 * @param {number | null} part
 * @param {string} format
 * @param {Set<string>} [reserved]
 */
export function outputName(filename, part, format, reserved) {
  const stem = safeName(filename.replace(/\.[^.]+$/, '')) + (part ? '-part-' + part : '');
  const extension = format === 'jpeg' ? '.jpg' : '.' + format;
  let name = stem + extension;
  if (reserved) {
    let suffix = 2;
    while (reserved.has(name.toLowerCase())) name = stem + '-' + suffix++ + extension;
    reserved.add(name.toLowerCase());
  }
  return name;
}

/**
 * @param {Blob} blob
 * @param {string} name
 */
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
