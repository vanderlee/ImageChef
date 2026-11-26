# ImageChef

ImageChef is a static, browser-local image recipe editor. It runs without an application server or build step.

## Run locally

From this directory, run `python -m http.server 8000 --bind 127.0.0.1` and open `http://127.0.0.1:8000` in your browser. To deploy, serve the HTML, CSS, JavaScript, and `vendor` directory together on any static host. Serve WebAssembly files as `application/wasm`.

Choose a premade recipe or add operations to a blank recipe, then drop in your images. Use the preview selector to inspect the original, an enabled step, or the final result. If you add Extract Parts, draw and save selections for each image you want to include. Use Export images to download the full recipe results.

Save recipe downloads version 2 JSON with the step order, settings, and export format. ImageChef automatically expands the combined operations when importing a version 1 recipe or restoring a version 1 browser draft. Image files and selections stay with the current session.

The app limits working canvases to 16,384 pixels per side and 16,777,216 pixels total. A file or part that exceeds those limits is reported individually. ZIP files use stored entries because JPEG, PNG, and WebP are already compressed.

The WebP fallback bundles the scalar encoder and options from [@jsquash/webp 1.5.0](https://www.npmjs.com/package/@jsquash/webp/v/1.5.0) under `vendor/webp`, with its upstream licenses. It is loaded only when the browser's canvas cannot encode WebP.
