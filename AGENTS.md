# ImageChef

- Do not read, use, or modify `HUMANS.md` unless the user explicitly asks you to. Leave it in place.
- Keep ImageChef a static, browser-local app. Use native ES modules and browser APIs. Keep image files and selections in the current session. Only the recipe draft belongs in `localStorage`.

## Where to make changes

- `public/index.html` and `public/css/styles.css` define the interface. `public/js/ui/app.js` coordinates UI state, draft persistence, previews, and exports.
- `public/js/recipes/recipes.js` defines operation settings, presets, export settings, and recipe JSON. Save version 2 recipes and preserve version 1 migration for both imports and saved browser drafts.
- `public/js/images/images.js` owns Canvas processing, selection validity, and image encoding. Use `runRecipe` for both previews and exports. Preserve the limits of 16,384 pixels per side and 16,777,216 pixels total, and report oversized outputs per file or part.
- `public/js/ui/selection-editor.js` handles drawing and saving Extract Parts selections for each image. `public/js/export/downloads.js` handles output names, downloads, and ZIP packaging.
- `public/js/export/webp.js` wraps the bundled encoder in `public/vendor/webp/`. Keep the fallback lazy and use it when native Canvas WebP encoding is unavailable. Static hosts must serve `.wasm` files as `application/wasm`.

## Verification

- Run `node --test tests/trim.test.mjs` from the project root. It covers trim behavior and recipe handling.
- Track the process ID of any browser-check server you start. When checks finish or the task is interrupted, stop that process and any Python child it launched, then verify they exited before handing off. Leave pre-existing servers running.
- For browser checks, run `python -m http.server 8000 --bind 127.0.0.1 --directory public` from the project root and open `http://127.0.0.1:8000`. For pipeline changes, load a sample image, compare the relevant step preview with the exported result, and exercise saved selections when Extract Parts is involved.
