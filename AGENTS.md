# ImageChef

- Do not read, use, or modify `HUMANS.md` unless the user explicitly asks you to. Leave it in place.
- Keep ImageChef a static, browser-local app. Use native ES modules and browser APIs. Keep image files and selections in the current session. Only the recipe draft belongs in `localStorage`.

## Where to make changes

- `index.html` and `styles.css` define the interface. `app.js` coordinates UI state, draft persistence, previews, and exports.
- `recipes.js` defines operation settings, presets, export settings, and recipe JSON. Save version 2 recipes and preserve version 1 migration for both imports and saved browser drafts.
- `images.js` owns Canvas processing, selection validity, and image encoding. Use `runRecipe` for both previews and exports. Preserve the limits of 16,384 pixels per side and 16,777,216 pixels total, and report oversized outputs per file or part.
- `selection-editor.js` handles drawing and saving Extract Parts selections for each image. `downloads.js` handles output names, downloads, and ZIP packaging.
- `webp.js` wraps the bundled encoder in `vendor/webp/`. Keep the fallback lazy and use it when native Canvas WebP encoding is unavailable. Static hosts must serve `.wasm` files as `application/wasm`.

## Verification

- Run `node --test tests/trim.test.mjs` from the project root. It covers trim behavior and recipe handling.
- For browser checks, run `python -m http.server 8000 --bind 127.0.0.1` from the project root and open `http://127.0.0.1:8000`. For pipeline changes, load a sample image, compare the relevant step preview with the exported result, and exercise saved selections when Extract Parts is involved.
