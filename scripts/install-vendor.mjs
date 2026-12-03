import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

async function installAssets(packageName, directory, assets) {
  const source = join(root, 'node_modules', packageName);
  const destination = join(root, 'public', 'vendor', directory);

  for (const [sourcePath, destinationPath = sourcePath] of assets) {
    const target = join(destination, destinationPath);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(source, sourcePath), target);
  }
}

await Promise.all([
  installAssets('vanderlee-colorpicker', 'colorpicker', [
    ['LICENSE'],
    ['colorpicker.js'],
    ['colorpicker.mjs'],
    ['jquery.colorpicker.css'],
    ['images/map.png'],
    ['images/map-opacity.png'],
    ['images/map-pointer.png'],
    ['images/bar.png'],
    ['images/bar-opacity.png'],
    ['images/bar-alpha.png'],
    ['images/bar-pointer.png'],
    ['images/preview-opacity.png'],
    ['images/128/map.png'],
    ['images/128/bar.png'],
    ['images/128/bar-alpha.png'],
  ]),
  installAssets('@jsquash/webp', 'webp', [
    ['LICENSE'],
    ['meta.js'],
    ['codec/LICENSE.codec.md', 'LICENSE.codec.md'],
    ['codec/enc/webp_enc.js', 'webp_enc.js'],
    ['codec/enc/webp_enc.wasm', 'webp_enc.wasm'],
  ]),
]);
