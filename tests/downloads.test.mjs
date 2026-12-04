import assert from 'node:assert/strict';
import test from 'node:test';
import { makeZip, outputName, safeName } from '../public/js/export/downloads.js';

test('download names sanitize invalid characters, preserve inner dots, and use the JPEG extension', () => {
  assert.equal(safeName(' ..a<b>:c/d\\e|f?g*h" . '), 'a-b--c-d-e-f-g-h-');
  assert.equal(safeName(' ... '), 'image');
  assert.equal(safeName('a'.repeat(101)), 'a'.repeat(100));
  assert.equal(safeName('a'.repeat(99) + '\u{1F34A}'), 'a'.repeat(99));
  assert.equal(safeName('a'.repeat(99) + '.png'), 'a'.repeat(99));
  assert.equal(outputName('scan.v2.png', 3, 'jpeg'), 'scan.v2-part-3.jpg');
});

test('batch names avoid case-insensitive collisions with existing names and numbered parts', () => {
  const reserved = new Set();
  assert.equal(outputName('Scan.png', 1, 'png', reserved), 'Scan-part-1.png');
  assert.equal(outputName('scan-part-1-2.jpg', null, 'png', reserved), 'scan-part-1-2.png');
  assert.equal(outputName('scan.webp', 1, 'png', reserved), 'scan-part-1-3.png');
});

test('ZIP stores UTF-8 filenames, payloads, CRCs, and matching directory offsets', async () => {
  const files = [
    { name: 'café.png', blob: new Blob(['123456789']), crc: 0xcbf43926 },
    { name: 'empty.png', blob: new Blob(), crc: 0 },
  ];
  const archive = await makeZip(files);
  const bytes = await archive.arrayBuffer();
  const view = new DataView(bytes);
  const word = offset => view.getUint16(offset, true);
  const integer = offset => view.getUint32(offset, true);
  const string = (offset, length) => new TextDecoder().decode(bytes.slice(offset, offset + length));
  const footer = bytes.byteLength - 22;
  assert.equal(archive.type, 'application/zip');
  assert.equal(integer(footer), 0x06054b50);
  assert.equal(word(footer + 10), files.length);
  const directoryStart = integer(footer + 16);
  assert.equal(directoryStart + integer(footer + 12), footer);

  let local = 0;
  let central = directoryStart;
  for (const { name, blob, crc } of files) {
    assert.equal(integer(local), 0x04034b50);
    assert.equal(word(local + 6), 0x0800);
    assert.equal(word(local + 8), 0);
    assert.equal(integer(local + 14), crc);
    assert.equal(integer(local + 18), blob.size);
    assert.equal(integer(local + 22), blob.size);
    const nameLength = word(local + 26);
    assert.equal(string(local + 30, nameLength), name);
    assert.equal(string(local + 30 + nameLength, blob.size), await blob.text());

    assert.equal(integer(central), 0x02014b50);
    assert.equal(integer(central + 16), crc);
    assert.equal(integer(central + 42), local);
    assert.equal(word(central + 28), nameLength);
    assert.equal(string(central + 46, nameLength), name);
    local += 30 + nameLength + blob.size;
    central += 46 + nameLength;
  }
  assert.equal(local, directoryStart);
  assert.equal(central, footer);
});

test('ZIP rejects count and size overflow before reading payloads', async () => {
  await assert.rejects(makeZip(new Array(65536)), /Too many files/);
  await assert.rejects(makeZip([{ name: 'large.png', blob: { size: 2 ** 32 } }]), /4 GB ZIP limit/);
  await assert.rejects(makeZip([{ name: 'a', blob: { size: 2 ** 32 - 40 } }]), /4 GB ZIP limit/);
  await assert.rejects(makeZip([{ name: 'é'.repeat(32768), blob: new Blob() }]), /filename is too long/);
});

test('ZIP observes cancellation before it reads and after an in-flight read', async () => {
  const controller = new AbortController();
  const reason = new Error('Cancel ZIP');
  const blob = {
    size: 8 * 1024 * 1024,
    slice(start, end) {
      assert.ok(end - start <= 1024 * 1024);
      reads.push(start);
      return {
        async arrayBuffer() {
          if (reads.length === 2) controller.abort(reason);
          return new ArrayBuffer(end - start);
        },
      };
    },
  };
  const reads = [];
  await assert.rejects(makeZip([{ name: 'large.png', blob }], controller.signal), error => error === reason);
  assert.deepEqual(reads, [0, 1024 * 1024]);
  await assert.rejects(makeZip([{ name: 'unread.png', blob: null }], controller.signal), error => error === reason);
});
