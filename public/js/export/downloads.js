const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function zipHeader(size, fields) {
  const view = new DataView(new ArrayBuffer(size));
  for (const [offset, value, wide] of fields) {
    if (wide) view.setUint32(offset, value, true);
    else view.setUint16(offset, value, true);
  }
  return view.buffer;
}

export async function makeZip(files, signal) {
  const entries = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  if (files.length > 65535) throw new Error('Too many files for one ZIP archive.');
  for (const { blob, name } of files) {
    signal?.throwIfAborted();
    const filename = encoder.encode(name);
    const size = blob.size;
    if (offset + size + 30 + filename.length > 0xffffffff) throw new Error('Results exceed the 4 GB ZIP limit.');
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const local = zipHeader(30, [
      [0, 0x04034b50, true], [4, 20], [6, 0x0800], [12, 0x21], [14, crc, true],
      [18, size, true], [22, size, true], [26, filename.length],
    ]);
    const central = zipHeader(46, [
      [0, 0x02014b50, true], [4, 20], [6, 20], [8, 0x0800], [14, 0x21], [16, crc, true],
      [20, size, true], [24, size, true], [28, filename.length], [42, offset, true],
    ]);
    entries.push(local, filename, blob);
    directory.push(central, filename);
    offset += local.byteLength + filename.length + size;
    directorySize += central.byteLength + filename.length;
  }

  signal?.throwIfAborted();
  if (offset + directorySize + 22 > 0xffffffff) throw new Error('Results exceed the 4 GB ZIP limit.');
  const footer = zipHeader(22, [
    [0, 0x06054b50, true], [8, files.length], [10, files.length],
    [12, directorySize, true], [16, offset, true],
  ]);
  return new Blob([...entries, ...directory, footer], { type: 'application/zip' });
}

export function safeName(name) {
  const result = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/^[. ]+|[. ]+$/g, '');
  return (result || 'image').slice(0, 100);
}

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
