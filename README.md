# ImageChef

ImageChef is a static, browser-local image recipe editor. It runs without an application server or build step.

## Run locally

From this directory, run `npm ci` to install dependencies and copy the browser assets into `public/vendor/`. Then run `python -m http.server 8000 --bind 127.0.0.1 --directory public` and open `http://127.0.0.1:8000` in your browser. For deployment, run `npm ci --omit=dev` and publish `public/` as the document root. Serve WebAssembly files as `application/wasm`.

Choose a premade recipe or add operations to a blank recipe, then drop in your images. Use the preview selector to inspect the original, an enabled step, or the final result. If you add Extract Parts, draw and save selections for each image you want to include. Use Export images to download the full recipe results.

Export recipe downloads version 2 JSON with the step order, settings, and export format. The save icon beside the recipe name saves a copy of the recipe in the browser's recipe library. Each save or import creates a separate entry, including when names match. ImageChef automatically expands the combined operations when importing a version 1 recipe or restoring a version 1 browser draft. Image files and selections stay with the current session.

Saved and imported recipes stay in the recipe list across refreshes in the same browser profile and site. To move a recipe to another device, import its downloaded JSON there.

The app limits working canvases to 16,384 pixels per side and 16,777,216 pixels total. A file or part that exceeds those limits is reported individually. Multipart previews retain up to 33,554,432 output pixels per step and report parts omitted from the preview. The preview budget applies only to previews. Batch export accepts up to 512 MiB of encoded image data per batch. Under **Output**, **Download as** defaults to **Individual files**. If your browser blocks multiple downloads, allow them for ImageChef or choose **ZIP file** to download one archive. ZIP packaging runs in a worker and uses stored entries because JPEG, PNG, and WebP are already compressed.

Automatic exports use the recipe settings captured when the images were opened. For Extract Parts, the app waits for selections and cancels pending automatic exports if the extraction step or its framing changes. You can then export manually.

The installer copies the standalone picker and the scalar WebP encoder, including their licenses. ImageChef loads the encoder on demand for WebP export. [Vanderlee Colorpicker](https://github.com/vanderlee/colorpicker) · [@jsquash/webp](https://www.npmjs.com/package/@jsquash/webp)

## Run the tests

Use Node.js 24 and Python 3. From the project root, run:

```sh
npm ci
npx playwright install chromium
npm test
```

`npm run test:unit` runs the Node tests. `npm run test:browser` runs the Playwright tests in headless Chromium and starts the local Python server if needed. If port 8000 already serves ImageChef at a different path, set `IMAGECHEF_TEST_URL` to the app's base URL with a trailing slash.

## Run the linters

After `npm ci`, run `npm run lint` to run ESLint, Stylelint, and HTML Validate. Use `npm run lint:js`, `npm run lint:css`, or `npm run lint:html` for an individual check. The GitHub Actions test workflow also runs all three checks.

Run `npm run typecheck` to check the JavaScript in `public/js/` with TypeScript's strict `checkJs`. The checker reads JSDoc in the native JavaScript modules and emits no files. The GitHub Actions test workflow runs this check after linting.
