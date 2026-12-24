import { operations, presets, defaultPreset, exportFields, exportFieldVisible, makeStep, makeRecipe, parseRecipe, serializeRecipe, nextId } from '../recipes/recipes.js';
import { deleteSavedRecipe, openRecipeLibrary, readSavedRecipes, writeSavedRecipe } from '../recipes/library.js';
import { context } from '../images/canvas.js';
import { canvas, isAnimated, extractionKey, selectionStatus } from '../images/images.js';
import { processImage, releaseImages } from '../images/pipeline.js';
import { openSelectionEditor } from './selection-editor.js';
import { createColorField } from './color-picker.js';
import { createExportController } from './export-controller.js';
import { download, outputName, safeName } from '../export/downloads.js';

/**
 * @typedef {import('../recipes/recipes.js').Recipe} Recipe
 * @typedef {import('../recipes/recipes.js').RecipeStep} RecipeStep
 * @typedef {import('../recipes/recipes.js').Settings} Settings
 * @typedef {import('../images/images.js').ImageIssue} ImageIssue
 * @typedef {import('../images/pipeline.js').PreviewJob} PreviewJob
 * @typedef {import('../images/pipeline.js').ExportJob} ExportJob
 * @typedef {import('../images/pipeline.js').ImageResults} ImageResults
 * @typedef {import('../images/pipeline.js').PreviewResult} PreviewResult
 * @typedef {import('../images/pipeline.js').PreviewPart} PreviewPart
 * @typedef {{id: string, file: File, selections: Map<string, import('../images/images.js').Selection>, error?: string, animated?: boolean, resultStatus?: string | null}} ImageInput
 */

/**
 * @typedef {object} PageControls
 * @property {HTMLInputElement} recipe-name
 * @property {HTMLInputElement} recipe-search
 * @property {HTMLInputElement} step-search
 * @property {HTMLInputElement} recipe-file
 * @property {HTMLInputElement} files
 * @property {HTMLTextAreaElement} recipe-description
 * @property {HTMLSelectElement} preview-view
 * @property {HTMLDialogElement} add-step-dialog
 * @property {HTMLDialogElement} removal-dialog
 */

/**
 * @template {string} Id
 * @param {Id} id
 * @returns {Id extends keyof PageControls ? PageControls[Id] : HTMLElement}
 */
const byId = (id) => /** @type {Id extends keyof PageControls ? PageControls[Id] : HTMLElement} */ (document.getElementById(id));
// Keep the existing storage key so drafts can migrate across recipe versions.
const storageKey = 'imagechef.recipe.v1';
/** @type {ImageInput[]} */
const inputs = [];
const batchExport = createExportController({
  inputs, snapshotRecipe, processInput, issueText, closeInputs,
  isAutoClose,
  onBatchFinished: renderInputs,
  onPreferenceChanged: persist,
});
let recipe = restoreRecipe();
/**
 * @type {Recipe | null | undefined}
 */
let previousRecipe;
/** @type {Map<IDBValidKey, Omit<import('../recipes/library.js').SavedRecipe, 'id'>>} */
const savedRecipes = new Map();
const recipeLibrary = openRecipeLibrary();
const trashIcon = '<path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7"/>';
/**
 * @type {ImageInput | undefined}
 */
let selectedInput;
let previewStage = 'final';
let selectedPart = 0;
let actualSize = false;
/**
 * @type {string | undefined}
 */
let soloPreviewSide;
/**
 * @type {AbortController | undefined}
 */
let previewController;
/**
 * @type {number | undefined}
 */
let previewTimer;
/**
 * @type {PreviewResult | undefined}
 */
let displayedPreview;
/** @type {WeakMap<RecipeStep, symbol>} */
const watermarkLoads = new WeakMap();
/** @type {WeakSet<RecipeStep>} */
let expandedSteps = new WeakSet();
/**
 * @type {number | undefined}
 */
let noticeTimer;
let openingEditor = false;

function isAutoClose() {
  return byId('auto-close').getAttribute('aria-checked') === 'true';
}

/** @param {boolean} enabled */
function setAutoClose(enabled) {
  const toggle = byId('auto-close');
  toggle.setAttribute('aria-checked', String(enabled));
  toggle.title = enabled
    ? 'Auto-close enabled. Only the last image remains open and tabs are hidden.'
    : 'Keep images open and show image tabs. Switch to auto-close.';
}

function restoreRecipe() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return makeRecipe(defaultPreset);
    const restored = parseRecipe(saved);
    const preferences = JSON.parse(saved);
    batchExport.autoDownload = preferences.autoDownload !== false;
    const autoClose = typeof preferences.autoClose === 'boolean'
      ? preferences.autoClose
      : preferences.keepLastUpload === true || preferences.export?.closeAfterExport === true;
    setAutoClose(autoClose);
    persist(restored);
    return restored;
  } catch {
    return makeRecipe(defaultPreset);
  }
}

function persist(draft = recipe) {
  try {
    const saved = JSON.parse(serializeRecipe(draft));
    localStorage.setItem(storageKey, JSON.stringify({
      ...saved,
      autoDownload: batchExport.autoDownload,
      autoClose: isAutoClose(),
    }));
  } catch {
    // The recipe remains usable when browser storage is blocked or full.
  }
}

/**
 * @template {keyof HTMLElementTagNameMap} Tag
 * @param {Tag} tag
 * @param {string} [className]
 * @param {string} [content]
 * @returns {HTMLElementTagNameMap[Tag]}
 */
function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

/**
 * @param {string | undefined} label
 * @param {(event: MouseEvent) => void} action
 * @param {string} [className]
 */
function button(label, action, className, disabled = false) {
  const control = element('button', className, label);
  control.type = 'button';
  control.disabled = disabled;
  control.addEventListener('click', action);
  return control;
}

/**
 * @param {string} label
 * @param {string} icon
 * @param {(event: MouseEvent) => void} action
 */
function stepIconButton(label, icon, action, disabled = false) {
  const control = button(undefined, action, 'step-icon', disabled);
  control.setAttribute('aria-label', label);
  control.title = label;
  control.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
    + ' stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + icon + '</svg>';
  return control;
}

/** @param {string} message */
function notify(message) {
  const notice = byId('notice');
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4200);
}

function extractionStep() {
  return recipe.steps.find(step => step.type === 'extract' && step.enabled);
}

/** @param {ImageInput} input */
function sourceStatus(input) {
  if (input.error) return 'Failed';
  const step = extractionStep();
  if (step) {
    const status = selectionStatus(input.selections.get(step.id), recipe.steps, step.id);
    if (status) return status;
  }
  if (input.resultStatus) return input.resultStatus;
  return 'Loaded';
}

/** @param {Recipe} next */
function replaceRecipe(next) {
  // Only the active recipe and the recipe available through Undo keep selection data.
  const keep = new Set(recipe.steps.map(step => step.id));
  for (const input of inputs) {
    for (const id of input.selections.keys()) {
      if (!keep.has(id)) input.selections.delete(id);
    }
  }
  previousRecipe = recipe;
  recipe = next;
  expandedSteps = new WeakSet();
  previewStage = 'final';
  selectedPart = 0;
  renderRecipe();
  recipeChanged();
}

async function restoreSavedRecipes() {
  try {
    const entries = await readSavedRecipes(await recipeLibrary);
    for (const entry of entries) {
      if (!savedRecipes.has(entry.id)) savedRecipes.set(entry.id, entry);
    }

    renderRecipeLibrary();
  } catch {
    notify('Could not load saved recipes from browser storage.');
  }
}

/**
 * @param {Recipe} draft
 * @param {{ confirmOverwrite?: boolean }} [options]
 */
async function rememberRecipe(draft, { confirmOverwrite = false } = {}) {
  const name = draft.name.trim() || 'Untitled recipe';
  const entry = { name, source: serializeRecipe(draft), description: draft.description };

  const database = await recipeLibrary;
  const existing = confirmOverwrite
    ? (await readSavedRecipes(database)).findLast(saved => saved.name === name)
    : undefined;
  if (existing && !window.confirm(`Overwrite the most recently saved recipe named “${name}”?`)) return false;

  const id = await writeSavedRecipe(database, entry, existing?.id);
  savedRecipes.set(id, entry);
  renderRecipeLibrary();
  return true;
}

/** @param {Recipe} next */
function loadLibraryRecipe(next) {
  replaceRecipe(next);

  const search = byId('recipe-search');
  if (search.value) {
    search.value = '';
    search.focus();
    renderRecipeLibrary();
  }
}

/**
 * @param {IDBValidKey} id
 * @param {string} name
 */
function confirmRecipeDeletion(id, name) {
  confirmRemoval('Delete recipe?', `Delete “${name}” from this browser?`, 'Delete', async () => {
    try {
      await deleteSavedRecipe(await recipeLibrary, id);
    } catch {
      notify('Could not delete the recipe from browser storage.');
      return;
    }

    savedRecipes.delete(id);
    if (document.activeElement?.closest('.saved-recipe-row')) byId('recipe-search').focus();
    renderRecipeLibrary();
  });
}

function renderRecipeLibrary() {
  const query = byId('recipe-search').value.trim().toLowerCase();
  const scoreMatch = makeSearchScorer(query);
  const savedList = byId('saved-recipes');
  const presetList = byId('presets');
  savedList.replaceChildren();
  presetList.replaceChildren();
  const results = [];

  for (const [id, { name: label, source, description }] of savedRecipes) {
    const score = scoreMatch(`${label} ${description}`);
    if (!Number.isFinite(score)) continue;

    const control = button(label, () => loadLibraryRecipe(parseRecipe(source)), 'preset saved-recipe');
    control.title = description ?? '';
    const remove = stepIconButton('Delete ' + label, trashIcon, () => confirmRecipeDeletion(id, label));
    remove.setAttribute('aria-haspopup', 'dialog');

    const row = element('div', 'saved-recipe-row');
    row.append(control, remove);
    results.push({ score, control: row, list: query ? presetList : savedList });
  }

  for (const preset of presets) {
    const score = scoreMatch(`${preset.name} ${preset.description}`);
    if (!Number.isFinite(score)) continue;

    const control = button('', () => loadLibraryRecipe(makeRecipe(preset)), 'preset preset-with-icon');
    control.title = preset.description;

    const icon = element('span', 'operation-icon', preset.icon);
    icon.setAttribute('aria-hidden', 'true');
    control.append(icon, element('span', '', preset.name));
    results.push({ score, control, list: presetList });
  }

  results.sort((first, second) => first.score - second.score);
  for (const { control, list } of results) list.append(control);

  const topMatch = query ? presetList.querySelector('.preset') : savedList.firstElementChild ?? presetList.firstElementChild;
  if (query) topMatch?.setAttribute('aria-current', 'true');
  byId('recipe-search-empty').hidden = Boolean(topMatch);
}

function renderLibrary() {
  const library = byId('operations');
  const query = byId('step-search').value.trim().toLowerCase();
  const scoreMatch = makeSearchScorer(query);
  library.replaceChildren();

  const results = Object.entries(operations)
    .map(([type, operation]) => ({
      type,
      operation,
      score: scoreMatch(`${operation.name} ${operation.description} ${operation.group}`),
    }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((first, second) => first.score - second.score);

  let group;
  for (const { type, operation } of results) {
    if (!query && operation.group !== group) {
      group = operation.group;
      library.append(element('h3', 'operation-group', group));
    }
    const blocked = type === 'extract' && recipe.steps.some(step => step.type === 'extract');
    const control = button('', () => {
      const step = makeStep(type);
      recipe.steps.push(step);
      expandedSteps.add(step);
      byId('add-step-dialog').close();
      renderRecipe();
      recipeChanged();
      byId('steps').lastElementChild?.querySelector('button')?.focus();
    }, 'operation', blocked);
    const icon = element('span', 'operation-icon', operation.icon);
    icon.setAttribute('aria-hidden', 'true');
    const label = element('span', '', operation.name);
    label.append(element('small', '', operation.description));
    control.append(icon, label);
    if (blocked) control.title = 'Only one Extract Parts step is allowed';
    library.append(control);
  }

  library.querySelector('.operation:not(:disabled)')?.setAttribute('aria-current', 'true');
  library.scrollTop = 0;
  byId('no-matching-steps').hidden = library.childElementCount > 0;
}

/** @param {string} query @returns {(text: string) => number} */
function makeSearchScorer(query) {
  const terms = query.match(/[\p{L}\p{N}]+/gu);
  if (!terms) return text => text.toLowerCase().includes(query) ? 0 : Infinity;

  return text => {
    /** @type {string[]} */
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    let score = 0;
    for (const term of terms) {
      if (words.includes(term)) continue;
      if (words.some(word => word.includes(term))) {
        score++;
      } else if (words.some(word => fuzzySearchMatch(term, word))) {
        // A fuzzy term ranks below any combination of exact and partial terms.
        score += terms.length + 1;
      } else {
        return Infinity;
      }
    }

    return score;
  };
}

/**
 * @param {string} term
 * @param {string} word
 */
function fuzzySearchMatch(term, word) {
  if (term.length < 3) return false;

  let matchedLetters = 0;
  for (const letter of word) {
    if (letter === term[matchedLetters]) matchedLetters++;
    if (matchedLetters === term.length) return true;
  }

  if (term.length < 4 || Math.abs(term.length - word.length) > 1) return false;

  // Compare the suffixes after the first mismatch to allow a single typo.
  let mismatch = 0;
  while (term[mismatch] === word[mismatch]) mismatch++;

  if (term.length > word.length) return term.slice(mismatch + 1) === word.slice(mismatch);
  if (word.length > term.length) return term.slice(mismatch) === word.slice(mismatch + 1);
  if (term.slice(mismatch + 1) === word.slice(mismatch + 1)) return true;

  return term[mismatch] === word[mismatch + 1]
    && term[mismatch + 1] === word[mismatch]
    && term.slice(mismatch + 2) === word.slice(mismatch + 2);
}

/**
 * @param {KeyboardEvent} event
 * @param {HTMLInputElement} search
 */
function clearSearchOnEscape(event, search) {
  if (event.key !== 'Escape' || event.isComposing || !search.value) return;

  event.preventDefault();
  search.value = '';
  search.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * @param {KeyboardEvent} event
 * @param {HTMLElement} results
 * @param {string} resultSelector
 */
function navigateSearchResults(event, results, resultSelector) {
  if (event.isComposing || !['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;

  const highlighted = results.querySelector('[aria-current="true"]');
  if (!(highlighted instanceof HTMLElement)) return;

  event.preventDefault();
  if (event.key === 'Enter') {
    if (!event.repeat) highlighted.click();
    return;
  }

  const matches = [...results.querySelectorAll(resultSelector)];
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  const currentIndex = matches.indexOf(highlighted);
  const nextIndex = (currentIndex + direction + matches.length) % matches.length;
  const next = matches[nextIndex];
  if (next === highlighted) return;

  highlighted.removeAttribute('aria-current');
  next.setAttribute('aria-current', 'true');
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** @param {RecipeStep} step */
function renderWatermarkImage(step) {
  const controls = element('div', 'watermark-image');
  const label = element('label', 'watermark-drop');
  const picker = element('input');
  picker.type = 'file';
  picker.accept = 'image/*';
  const status = element('span', 'watermark-status', step.watermark?.name ?? 'Choose or drop a watermark image');
  status.setAttribute('aria-live', 'polite');
  picker.setAttribute('aria-label', 'Watermark image');
  const remove = button('Remove watermark image', () => {
    watermarkLoads.delete(step);
    delete step.watermark;
    status.textContent = 'Choose or drop a watermark image';
    remove.hidden = true;
    picker.focus();
    recipeChanged();
  });
  remove.hidden = !step.watermark;

  /** @param {File[]} files */
  async function loadImage(files) {
    if (!files.length) return;
    const request = Symbol();
    watermarkLoads.set(step, request);
    status.textContent = 'Loading watermark…';
    try {
      if (files.length !== 1) throw new Error('Choose one watermark image.');
      const [file] = files;
      await processImage({ kind: 'validate', file });
      if (watermarkLoads.get(step) !== request || !recipe.steps.includes(step)) return;
      step.watermark = { file, name: file.name, revision: nextId() };
      status.textContent = file.name;
      remove.hidden = false;
      if (!controls.isConnected) renderRecipe();
      recipeChanged();
    } catch (error) {
      if (watermarkLoads.get(step) !== request) return;
      status.textContent = step.watermark
        ? (error instanceof Error ? error.message : String(error)) + ' Still using ' + step.watermark.name + '.'
        : (error instanceof Error ? error.message : String(error));
    }
  }

  picker.addEventListener('change', () => {
    void loadImage([...(picker.files ?? [])]);
    picker.value = '';
  });
  for (const type of /** @type {const} */ (['dragenter', 'dragover', 'drop'])) {
    label.addEventListener(type, event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      clearDropOverlay();
      event.dataTransfer.dropEffect = 'copy';
      label.classList.toggle('dragging', type !== 'drop');
      if (type === 'drop') void loadImage([...event.dataTransfer.files]);
    });
  }
  label.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node) || !label.contains(event.relatedTarget)) label.classList.remove('dragging');
  });
  label.append(status, picker);
  controls.append(label, remove);
  return controls;
}

/**
 * @param {import('../recipes/recipes.js').Fields} definitions
 * @param {Settings} values
 * @param {(key: string) => void} onChange
 * @param {(key: string) => boolean} [visible]
 */
function renderFields(definitions, values, onChange, visible = () => true) {
  const fields = document.createDocumentFragment();
  /** @type {HTMLInputElement | undefined} */
  let opacityControl;
  /** @type {HTMLInputElement | undefined} */
  let opacitySlider;
  for (const [key, field] of Object.entries(definitions)) {
    if (!visible(key)) continue;
    if (!field.options && typeof field.value === 'string') {
      const readOpacity = key === 'color' && typeof values.opacity === 'number' ? () => Number(values.opacity) : undefined;
      fields.append(createColorField(key, field.label, String(values[key] ?? field.value), (color, opacity) => {
        values[key] = color;
        if (readOpacity) {
          values.opacity = opacity;
          if (opacityControl) opacityControl.value = String(opacity);
          if (opacitySlider) opacitySlider.value = String(opacity);
        }
        onChange(key);
      }, readOpacity));
      continue;
    }
    /** @type {HTMLElement} */
    let label = element('label', 'field');
    const control = document.createElement(field.options ? 'select' : 'input');
    if (control instanceof HTMLSelectElement) {
      for (const option of field.options ?? []) {
        /** @type {Record<string, string>} */
        const names = { png: 'PNG', webp: 'WebP', jpeg: 'JPEG', margins: 'Add margins', fixed: 'Fit to canvas',
          transparency: 'Transparency', color: 'Specific color', auto: 'Auto-detect',
          paper: 'White Paper', matte: 'Existing Alpha Matte',
          levels: 'Per-channel levels', ordered: 'Ordered (Bayer 4×4)', floydSteinberg: 'Floyd–Steinberg',
          stucki: 'Stucki', atkinson: 'Atkinson', sierra: 'Sierra' };
        /** @type {Record<string, string>} */
        const exportNames = { individual: 'Individual files', zip: 'ZIP file',
          browser: 'Browser default', nearLossless: 'Near-lossless', size: 'File size', psnr: 'PSNR' };
        const display = names[option] ?? exportNames[option] ?? (key === 'rotation' ? option + '°'
          : option.charAt(0).toUpperCase() + option.slice(1));
        control.add(new Option(display, option));
      }
    } else if (typeof field.value === 'number') {
      control.type = 'number';
      control.min = String(field.min);
      control.max = String(field.max);
      control.step = field.decimal && values.units === 'percentage' ? 'any' : '1';
    } else {
      control.type = 'checkbox';
    }
    control.dataset.setting = key;
    control.value = String(values[key]);
    if (control instanceof HTMLInputElement) control.checked = values[key] === true;

    /** @type {HTMLInputElement | undefined} */
    let slider;
    const { min, max } = field;
    if (control instanceof HTMLInputElement && control.type === 'number'
      && min !== undefined && max !== undefined && (field.sliderMax || max - min <= 500)) {
      label = element('div', 'field');
      slider = element('input');
      slider.type = 'range';
      slider.min = control.min;
      slider.max = String(field.sliderMax ?? max);
      slider.step = control.step;
      slider.value = control.value;
      slider.setAttribute('aria-label', field.label + ' slider');
      control.setAttribute('aria-label', field.label);

      slider.addEventListener('input', () => {
        if (!slider) return;
        control.value = slider.value;
        values[key] = control.valueAsNumber;
        onChange(key);
      });
    }

    control.addEventListener('change', () => {
      /** @type {string | number | boolean} */
      let value = control.value;
      if (control instanceof HTMLInputElement && control.type === 'checkbox') value = control.checked;
      if (control instanceof HTMLInputElement && control.type === 'number' && min !== undefined && max !== undefined) {
        let number = Number(values[key]);
        if (Number.isFinite(control.valueAsNumber)) {
          number = control.step === 'any' ? control.valueAsNumber : Math.round(control.valueAsNumber);
        }
        value = Math.min(max, Math.max(min, number));
        control.value = String(value);
        if (slider) slider.value = String(value);
      }
      values[key] = value;
      onChange(key);
    });
    if (slider) {
      if (key === 'opacity' && control instanceof HTMLInputElement) {
        opacityControl = control;
        opacitySlider = slider;
      }
      const numericControls = element('div', 'numeric-controls');
      numericControls.append(slider, control);
      label.append(element('span', '', field.label), numericControls);
    } else if (control.type === 'checkbox') label.append(control, element('span', '', field.label));
    else label.append(element('span', '', field.label), control);
    fields.append(label);
  }
  return fields;
}

/**
 * @param {DocumentFragment} fields
 * @param {Settings} settings
 * @param {string} widthKey
 * @param {string} heightKey
 * @param {string} lockKey
 * @param {string} label
 */
function linkResizeBounds(fields, settings, widthKey, heightKey, lockKey, label) {
  const width = fields.querySelector('[data-setting="' + widthKey + '"]');
  const height = fields.querySelector('[data-setting="' + heightKey + '"]');
  if (!(width instanceof HTMLInputElement) || !(height instanceof HTMLInputElement)) return () => {};
  const widthField = width.closest('.field');
  const heightField = height.closest('.field');
  if (!widthField || !heightField) return () => {};
  const widthSlider = /** @type {HTMLInputElement | null} */ (widthField.querySelector('[type="range"]'));
  const heightSlider = /** @type {HTMLInputElement | null} */ (heightField.querySelector('[type="range"]'));
  const row = element('div', 'resize-bounds');
  let ratio = Number(settings[widthKey]) / Number(settings[heightKey]);

  const lock = button('', () => {
    settings[lockKey] = !settings[lockKey];
    ratio = Number(settings[widthKey]) / Number(settings[heightKey]);
    showLock();
    persist();
  }, 'resize-lock');
  lock.setAttribute('aria-label', label);
  lock.title = label;

  function showLock() {
    lock.textContent = settings[lockKey] ? '🔒' : '🔓';
    lock.setAttribute('aria-pressed', String(settings[lockKey]));
  }

  showLock();
  widthField.before(row);
  row.append(widthField, heightField, lock);

  return (/** @type {string} */ key) => {
    if (!settings[lockKey] || (key !== widthKey && key !== heightKey)) return;
    const minWidth = Math.max(Number(width.min), Number(height.min) * ratio);
    const maxWidth = Math.min(Number(width.max), Number(height.max) * ratio);
    const requestedWidth = key === widthKey ? Number(settings[widthKey]) : Number(settings[heightKey]) * ratio;
    const linkedWidth = Math.min(maxWidth, Math.max(minWidth, requestedWidth));
    settings[widthKey] = Math.round(linkedWidth);
    settings[heightKey] = Math.round(linkedWidth / ratio);
    width.value = String(settings[widthKey]);
    height.value = String(settings[heightKey]);
    if (widthSlider) widthSlider.value = width.value;
    if (heightSlider) heightSlider.value = height.value;
  };
}

/**
 * @param {string} id
 * @param {number} target
 */
function moveStep(id, target) {
  const index = recipe.steps.findIndex(step => step.id === id);
  if (index < 0 || index === target || target < 0 || target >= recipe.steps.length) return;
  const [step] = recipe.steps.splice(index, 1);
  recipe.steps.splice(target, 0, step);
  renderRecipe();
  recipeChanged();
}

function renderRecipe() {
  byId('recipe-name').value = recipe.name;
  byId('recipe-description').value = recipe.description;
  byId('undo-recipe').hidden = !previousRecipe;
  renderLibrary();
  const list = byId('steps');
  list.replaceChildren();

  const placeholder = element('li', 'step-placeholder');
  placeholder.setAttribute('aria-hidden', 'true');
  /** @type {number | undefined} */
  let draggedIndex;
  /** @type {number | undefined} */
  let dropIndex;

  list.ondragleave = (event) => {
    if (!(event.relatedTarget instanceof Node) || !list.contains(event.relatedTarget)) placeholder.remove();
  };
  placeholder.addEventListener('dragover', (event) => {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  placeholder.addEventListener('drop', (event) => {
    event.preventDefault();
    placeholder.remove();
    const id = event.dataTransfer?.getData('application/x-imagechef-step');
    if (id && dropIndex !== undefined) moveStep(id, dropIndex);
  });

  for (const [index, step] of recipe.steps.entries()) {
    const operation = operations[step.type];
    const item = element('li', 'step');
    item.dataset.disabled = String(!step.enabled);
    const heading = element('div', 'step-title');
    const handle = element('span', 'drag-handle', '⠿');
    handle.draggable = true;
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('dragstart', (event) => {
      if (!event.dataTransfer) return;
      event.dataTransfer.setData('application/x-imagechef-step', step.id);
      event.dataTransfer.effectAllowed = 'move';
      draggedIndex = index;
      placeholder.style.height = heading.getBoundingClientRect().height + 'px';
    });
    handle.addEventListener('dragend', () => {
      draggedIndex = undefined;
      placeholder.remove();
    });
    item.addEventListener('dragover', (event) => {
      if (draggedIndex === undefined || !event.dataTransfer?.types.includes('application/x-imagechef-step')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (index === draggedIndex) {
        placeholder.remove();
      } else if (dropIndex !== index || !placeholder.isConnected) {
        dropIndex = index;
        if (index < draggedIndex) item.before(placeholder);
        else item.after(placeholder);
      }
    });
    item.addEventListener('drop', (event) => {
      const id = event.dataTransfer?.getData('application/x-imagechef-step');
      if (!id) return;
      event.preventDefault();
      placeholder.remove();
      moveStep(id, index);
    });
    heading.append(handle);

    const actions = element('div', 'step-controls');
    const toggleKnob = step.enabled ? 16 : 8;
    const toggle = stepIconButton('Enable ' + operation.name,
      '<rect x="3" y="6" width="18" height="12" rx="6"/><circle cx="' + toggleKnob + '" cy="12" r="2"/>', () => {
      step.enabled = !step.enabled;
      renderRecipe();
      recipeChanged();
      const restoredToggle = /** @type {HTMLButtonElement} */ (
        byId('steps').children[index].querySelector('[data-action="toggle"]')
      );
      restoredToggle.focus();
    });
    toggle.dataset.action = 'toggle';
    toggle.setAttribute('aria-pressed', String(step.enabled));
    toggle.title = (step.enabled ? 'Disable ' : 'Enable ') + operation.name;
    const remove = stepIconButton('Remove ' + operation.name, trashIcon,
      () => confirmStepRemoval(step));
    remove.setAttribute('aria-haspopup', 'dialog');
    const preview = stepIconButton('Preview ' + operation.name,
      '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/>'
        + '<circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18"/>',
      () => setPreview(previewStage === step.id ? 'final' : step.id), !step.enabled);
    preview.dataset.previewStep = step.id;
    actions.append(toggle, remove, preview);
    heading.append(actions);
    const body = element('div');

    if (step.enabled && step.type === 'extract') {
      const selectionActions = element('div', 'step-buttons');
      selectionActions.append(button('Draw selections', () => startExtraction(selectedInput), 'draw-selections', !selectedInput));
      body.append(selectionActions);
    }
    if (Object.keys(operation.fields).length) {
      const settings = element('div', 'fields');
      const drawSettings = () => {
        const usesPercentage = step.settings.units === 'percentage';
        const canLimit = usesPercentage && step.settings.mode === 'fit';
        const showPixels = !usesPercentage || (canLimit && Boolean(step.settings.limitOutputSize));
        /** @type {((key: string) => void)[]} */
        const linkedFields = [];
        const fields = renderFields(operation.fields, step.settings, (key) => {
          for (const updateBounds of linkedFields) updateBounds(key);
          if (step.type === 'trim') delete step.settings.threshold;
          if (key === 'mode' || key === 'units' || key === 'limitOutputSize'
            || (step.type === 'posterize' && (key === 'palette' || key === 'dithering'))) {
            drawSettings();
            /** @type {HTMLElement} */ (settings.querySelector('[data-setting="' + key + '"]')).focus();
          }
          recipeChanged();
        }, (key) => {
          if (step.type === 'resize') {
            if (key === 'lockBounds' || key === 'lockPercentage') return false;
            if (key === 'limitOutputSize') return canLimit;
            if (key === 'width' || key === 'height') return showPixels;
            if (key === 'percentage' || key === 'heightPercentage') return usesPercentage;
            return true;
          }
          if (step.type === 'trim') return key === 'mode' || step.settings.mode === 'color';
          if (step.type === 'paperToTransparency' && step.settings.mode === 'matte') {
            return key === 'mode' || key === 'matte';
          }
          if (step.type === 'posterize' && key === 'levels') return step.settings.palette === 'levels';
          if (step.type === 'posterize' && key === 'ditheringAmount') return step.settings.dithering !== 'none';
          if (step.type !== 'pad' || key === 'mode') return true;
          return (key === 'width' || key === 'height') === (step.settings.mode === 'fixed');
        });
        if (step.type === 'resize' && usesPercentage) {
          linkedFields.push(linkResizeBounds(fields, step.settings,
            'percentage', 'heightPercentage', 'lockPercentage', 'Lock width and height percentages'));
        }
        if (step.type === 'resize' && showPixels) {
          linkedFields.push(linkResizeBounds(fields, step.settings,
            'width', 'height', 'lockBounds', 'Lock width and height in pixels'));
        }
        if (step.type === 'watermark') fields.prepend(renderWatermarkImage(step));
        settings.replaceChildren(fields);
      };
      drawSettings();
      body.append(settings);
    }

    if (body.childElementCount) {
      const title = button(operation.name, () => {
        body.hidden = !body.hidden;
        if (body.hidden) expandedSteps.delete(step);
        else expandedSteps.add(step);
        title.setAttribute('aria-expanded', String(!body.hidden));
      }, 'step-name');
      body.id = 'step-body-' + index;
      body.hidden = !expandedSteps.has(step);
      title.setAttribute('aria-controls', body.id);
      title.setAttribute('aria-expanded', String(!body.hidden));
      actions.before(title);
      item.append(heading, body);
    } else {
      actions.before(element('strong', 'step-name', operation.name));
      item.append(heading);
    }

    list.append(item);
  }
  renderExportSettings();
  updatePreviewOptions();
}

/**
 * @param {string} title
 * @param {string} message
 * @param {string} actionLabel
 * @param {() => void} action
 */
function confirmRemoval(title, message, actionLabel, action) {
  const dialog = byId('removal-dialog');
  const confirmButton = byId('confirm-removal');
  byId('removal-title').textContent = title;
  byId('removal-message').textContent = message;
  confirmButton.textContent = actionLabel;
  confirmButton.onclick = () => {
    dialog.close();
    action();
  };
  dialog.showModal();
}

/** @param {RecipeStep} step */
function confirmStepRemoval(step) {
  const message = 'Remove the ' + operations[step.type].name + ' step from this recipe?';
  confirmRemoval('Remove step?', message, 'Remove', () => {
    const index = recipe.steps.indexOf(step);
    if (index === -1) return;

    recipe.steps.splice(index, 1);
    for (const input of inputs) input.selections.delete(step.id);
    renderRecipe();
    recipeChanged();

    const nextToggle = /** @type {HTMLButtonElement} */ (
      byId('steps').children[Math.min(index, recipe.steps.length - 1)]?.querySelector('button:not(:disabled)')
    );
    (nextToggle ?? byId('add-step'))?.focus();
  });
}

function updateDownloadMode() {
  const toggle = byId('download-mode');
  const zip = recipe.export.downloadMode === 'zip';
  toggle.setAttribute('aria-checked', String(zip));
  toggle.title = zip
    ? 'Download as ZIP file. Switch to individual files.'
    : 'Download as individual files. Switch to ZIP file.';
}

function renderExportSettings() {
  updateDownloadMode();
  const settings = byId('export-settings');
  settings.replaceChildren(renderFields(exportFields, recipe.export, (key) => {
    if (['format', 'webpMode', 'webpGoal', 'jpegGoal', 'pngFlatten', 'webpAutoFilter', 'webpAlphaCompression'].includes(key)) {
      renderExportSettings();
      /** @type {HTMLElement} */ (settings.querySelector('[data-setting="' + key + '"]')).focus();
    }
    recipeChanged();
  }, key => exportFieldVisible(key, recipe.export)));
}

/** @returns {Recipe} */
function snapshotRecipe() {
  return {
    ...recipe,
    steps: recipe.steps.map(step => ({ ...step, settings: { ...step.settings } })),
    export: { ...recipe.export },
  };
}

function recipeChanged() {
  persist();
  for (const input of inputs) input.resultStatus = null;
  batchExport.recipeChanged(recipe.steps);
  renderInputs();
  schedulePreview();
}

function updatePreviewOptions() {
  const options = [
    new Option('Final result', 'final'),
    new Option('Original input', 'original'),
  ];
  for (const [index, step] of recipe.steps.entries()) {
    if (step.enabled) options.push(new Option((index + 1) + ' · ' + operations[step.type].name, step.id));
  }
  if (!options.some(option => option.value === previewStage)) previewStage = 'final';
  const select = byId('preview-view');
  select.replaceChildren(...options);
  select.value = previewStage;
  updateStepPreviewButtons();
}

/** @param {string} stage */
function setPreview(stage) {
  previewStage = stage;
  selectedPart = 0;
  soloPreviewSide = undefined;
  byId('preview-view').value = stage;
  updateStepPreviewButtons();
  schedulePreview();
}

function updateStepPreviewButtons() {
  for (const control of /** @type {NodeListOf<HTMLButtonElement>} */ (byId('steps').querySelectorAll('[data-preview-step]'))) {
    control.setAttribute('aria-pressed', String(control.dataset.previewStep === previewStage));
  }
}

function renderInputs() {
  batchExport.updateAvailability();
  const draw = /** @type {HTMLButtonElement} */ (byId('steps').querySelector('.draw-selections'));
  if (draw) draw.disabled = !selectedInput || Boolean(selectedInput.error);
  const list = byId('input-list');
  if (isAutoClose()) {
    list.hidden = true;
    list.replaceChildren();
    return;
  }
  list.hidden = false;
  const active = /** @type {HTMLElement} */ (document.activeElement);
  const focused = list.contains(active)
    ? { id: /** @type {HTMLElement} */ (active.closest('.input-row'))?.dataset.id, action: active.dataset.action }
    : null;
  list.replaceChildren();
  for (const input of inputs) {
    const row = element('div', 'input-row');
    row.dataset.id = input.id;
    const choose = button(input.file.name, () => chooseInput(input));
    choose.title = input.file.name;
    choose.dataset.action = 'choose';
    choose.setAttribute('aria-current', String(input === selectedInput));
    row.append(choose);
    const status = sourceStatus(input);
    if (extractionStep() && !input.error && ['Needs selections', 'Review selections', 'Skipped'].includes(status)) {
      const control = button(status, () => startExtraction(input));
      control.dataset.action = 'select';
      row.append(control);
    } else {
      const badge = element('span', 'input-status', status);
      if (input.error) badge.title = input.error;
      row.append(badge);
    }
    if (input.animated) {
      row.append(element('span', 'input-status', 'Animated · still frame'));
    }
    const close = () => {
      closeInputs([input]);
      const focusedTab = /** @type {HTMLButtonElement} */ (list.querySelector('[aria-current="true"]'));
      (focusedTab ?? byId('open-images')).focus();
    };
    const remove = button('×', close);
    remove.dataset.action = 'remove';
    remove.setAttribute('aria-label', 'Remove ' + input.file.name);
    remove.setAttribute('aria-keyshortcuts', 'Delete');
    remove.title = 'Close image (Delete when focused)';
    row.append(remove);
    row.addEventListener('keydown', event => {
      if (event.key !== 'Delete' || event.defaultPrevented || event.isComposing
          || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (!event.repeat) close();
    });
    list.append(row);
    if (focused?.id === input.id) {
      const target = /** @type {HTMLButtonElement | null} */ (row.querySelector('[data-action="' + focused.action + '"]'));
      (target ?? choose).focus();
    }
  }
}

/** @param {ImageInput[]} closed */
function closeInputs(closed) {
  if (!closed.length) return;
  const selectedIndex = selectedInput ? inputs.indexOf(selectedInput) : -1;
  const closedSet = new Set(closed);
  const next = inputs.slice(selectedIndex + 1).find(input => !closedSet.has(input))
    ?? inputs.slice(0, selectedIndex).findLast(input => !closedSet.has(input));
  for (let index = inputs.length - 1; index >= 0; index--) {
    if (closedSet.has(inputs[index])) inputs.splice(index, 1);
  }
  if (selectedInput && closedSet.has(selectedInput)) chooseInput(next);
  else renderInputs();
}

/** @param {ImageInput | undefined} input */
function chooseInput(input) {
  selectedInput = input;
  selectedPart = 0;
  actualSize = false;
  soloPreviewSide = undefined;
  renderInputs();
  schedulePreview();
}

/** @param {File[]} files */
async function addFiles(files) {
  if (!files.length) return;
  const autoClose = isAutoClose();
  const keepLastOnly = autoClose && !batchExport.autoDownload;
  const previouslyOpened = keepLastOnly ? [...inputs] : [];
  /** @type {ImageInput[]} */
  const added = (keepLastOnly ? files.slice(-1) : files)
    .map(file => ({ id: nextId(), file, selections: new Map() }));
  inputs.push(...added);
  if (keepLastOnly) closeInputs(previouslyOpened);
  if (autoClose) chooseInput(added[added.length - 1]);
  else if (!selectedInput) chooseInput(added[0]);
  else renderInputs();
  batchExport.imagesAdded(added);
  for (const input of added) {
    input.animated = await isAnimated(input.file).catch(() => false);
  }
  renderInputs();
}

function resetStage() {
  releaseImages(displayedPreview);
  displayedPreview = undefined;
  const stage = byId('preview-stage');
  stage.replaceChildren();
  byId('preview-details').replaceChildren();
  byId('preview-results').replaceChildren();
  byId('preview-results').hidden = true;
  return stage;
}

function schedulePreview() {
  clearTimeout(previewTimer);
  previewController?.abort();
  if (!selectedInput) {
    renderEmptyPreview();
    return;
  }
  const controller = new AbortController();
  previewController = controller;
  resetStage().setAttribute('aria-busy', 'true');
  previewTimer = setTimeout(() => updatePreview(selectedInput, controller.signal), 100);
}

function renderEmptyPreview() {
  const stage = resetStage();
  stage.setAttribute('aria-busy', 'false');
  const empty = element('div', 'empty-preview');
  const openImages = button('Open images', () => byId('files').click(), 'primary');
  empty.append(element('strong', '', 'Drop images to open'), openImages);
  stage.append(empty);
}

/** @param {ImageIssue} issue */
function issueText(issue) {
  return (issue.part ? 'Part ' + issue.part + ' · ' : '') + operations[issue.type].name + ' — ' + issue.message;
}

/**
 * @param {ImageBitmap} image
 * @param {number} maxWidth
 * @param {number} maxHeight
 */
function previewThumbnail(image, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const thumbnail = /** @type {HTMLCanvasElement} */ (canvas(width, height));
  thumbnail.classList.add('checker');
  context(thumbnail).drawImage(image, 0, 0, width, height);
  return thumbnail;
}

/**
 * @param {string} label
 * @param {string} className
 * @param {ImageBitmap} image
 * @param {(event: MouseEvent) => void} select
 */
function comparisonLabel(label, className, image, select) {
  const card = button('', select, 'comparison-label ' + className);
  card.setAttribute('aria-label', 'View full ' + label.toLowerCase() + ' image');
  const thumbnail = previewThumbnail(image, 168, 112);
  thumbnail.setAttribute('aria-hidden', 'true');
  card.append(element('span', '', label), thumbnail);
  return card;
}

/**
 * @param {ImageBitmap | undefined} original
 * @param {PreviewPart} item
 * @param {string} stageName
 * @param {boolean} compare
 */
function showPreviewCanvas(original, item, stageName, compare) {
  const frame = element('div', 'comparison');
  const stage = byId('preview-stage');
  /** @param {ImageBitmap | null} [image] */
  const setFrameSize = (image) => {
    const width = image?.width ?? Math.max(original?.width ?? 0, item.image.width);
    const height = image?.height ?? Math.max(original?.height ?? 0, item.image.height);
    frame.style.setProperty('--image-width', width + 'px');
    frame.style.setProperty('--image-height', height + 'px');
  };
  setFrameSize(compare ? null : item.image);

  /**
   * @param {ImageBitmap} bitmap
   * @param {string} label
   * @param {string} side
   */
  const addImage = (bitmap, label, side) => {
    const layer = element('div', 'comparison-layer ' + side);
    const image = /** @type {HTMLCanvasElement} */ (canvas(bitmap.width, bitmap.height));
    context(image).drawImage(bitmap, 0, 0);
    image.classList.add('checker');
    image.setAttribute('role', 'img');
    image.setAttribute('aria-label', label);
    image.style.setProperty('--canvas-width', image.width + 'px');
    image.style.setProperty('--canvas-ratio', String(image.width / image.height));
    layer.append(image);
    frame.append(layer);
  };

  const outputLabel = stageName + (item.part ? ' part ' + item.part : '');
  if (compare && original && original !== item.image) {
    addImage(original, 'Original', 'before');
    addImage(item.image, outputLabel, 'after');
  } else {
    addImage(item.image, outputLabel, '');
  }
  if (compare && original) {
    const line = element('div', 'comparison-line');
    line.setAttribute('aria-hidden', 'true');
    line.append(element('span', '', '‹ ›'));
    const split = element('input', 'comparison-range');
    split.type = 'range';
    split.min = '0';
    split.max = '100';
    split.value = '50';
    split.setAttribute('aria-label', 'Original and processed comparison split');
    const updateSplit = () => frame.style.setProperty('--split', split.value + '%');
    split.addEventListener('input', updateSplit);
    split.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse') return;
      const bounds = frame.getBoundingClientRect();
      split.value = String((event.clientX - bounds.left) / bounds.width * 100);
      updateSplit();
    });

    /** @type {HTMLButtonElement | undefined} */
    let activeThumbnail;
    const soloControls = element('div', 'comparison-controls');
    const soloLabel = element('span', '');
    const back = button('Back to split view', () => {
      soloPreviewSide = undefined;
      delete frame.dataset.solo;
      setFrameSize();
      activeThumbnail?.focus({ preventScroll: true });
    });
    soloControls.append(soloLabel, back);
    /** @param {string} side @param {string} label @param {ImageBitmap} image @param {HTMLButtonElement} control */
    const showFull = (side, label, image, control) => {
      soloPreviewSide = side;
      activeThumbnail = control;
      soloLabel.textContent = label;
      frame.dataset.solo = side;
      setFrameSize(image);
    };
    /** @param {string} side @param {string} label @param {ImageBitmap} image @param {MouseEvent} event */
    const selectFull = (side, label, image, event) => {
      if (!(event.currentTarget instanceof HTMLButtonElement)) return;
      showFull(side, label, image, event.currentTarget);
      stage.scrollTo(0, 0);
      back.focus({ preventScroll: true });
    };
    const originalThumbnail = comparisonLabel('Original', 'original-label', original,
      (event) => selectFull('original', 'Original', original, event));
    const processedThumbnail = comparisonLabel('Processed', 'processed-label', item.image,
      (event) => selectFull('processed', 'Processed', item.image, event));
    if (soloPreviewSide === 'original') {
      showFull('original', 'Original', original, originalThumbnail);
    } else if (soloPreviewSide === 'processed') {
      showFull('processed', 'Processed', item.image, processedThumbnail);
    }
    frame.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !frame.dataset.solo) return;
      event.stopPropagation();
      back.click();
    });
    frame.append(originalThumbnail, processedThumbnail, line, split, soloControls);
  }
  frame.classList.toggle('actual-size', actualSize);
  stage.replaceChildren(frame);
  return frame;
}

/**
 * @param {PreviewResult} result
 * @param {ImageInput} input
 * @param {string} view
 * @param {Recipe['export']} exportSettings
 */
function renderPreview(result, input, view, exportSettings) {
  const stage = resetStage();
  displayedPreview = result;
  stage.setAttribute('aria-busy', 'false');
  const details = byId('preview-details');
  const extractionRequired = ['Needs selections', 'Review selections', 'Skipped'].includes(result.status ?? '');
  if (!result.outputs.length) {
    const empty = element('div', 'empty-preview');
    empty.append(element('strong', '', result.status ?? result.issues[0]?.message ?? 'No result for this image'));
    if (extractionRequired) empty.append(button('Open extraction canvas', () => startExtraction(input), 'primary'));
    stage.append(empty);
    if (result.issues.length) details.textContent = result.issues.map(issueText).join(' · ');
    return;
  }
  const { outputs, original } = result;
  selectedPart = Math.min(selectedPart, outputs.length - 1);
  const stageName = byId('preview-view').selectedOptions[0]?.textContent ?? 'Preview';
  const thumbnails = byId('preview-results');

  /** @param {number} index */
  const show = (index) => {
    selectedPart = index;
    const item = outputs[index];
    const frame = showPreviewCanvas(original, item, stageName, view !== 'original');
    const format = view === 'final' ? ' · ' + exportSettings.format.toUpperCase() : '';
    const issues = result.issues.length ? ' · ' + result.issues.map(issueText).join(' · ') : '';
    details.textContent = item.image.width + ' × ' + item.image.height + format
      + (input.animated ? ' · Animation shown as a still frame' : '') + issues;
    const zoomButton = button(actualSize ? 'Fit' : 'Actual size', () => {
      actualSize = !actualSize;
      zoomButton.textContent = actualSize ? 'Fit' : 'Actual size';
      frame.classList.toggle('actual-size', actualSize);
    });
    details.append(zoomButton);
    if (view !== 'final') details.append(button('Final result', () => setPreview('final')));
    if (view === 'final') {
      details.append(button('Download image', async () => {
        try {
          const blob = await processImage({ kind: 'encode', image: item.image, exportSettings });
          download(blob, outputName(input.file.name, item.part, exportSettings.format));
          if (isAutoClose()) closeInputs(inputs.slice(0, -1));
        } catch (error) {
          notify((error instanceof Error ? error.message : String(error)));
        }
      }));
    }
    for (const [position, thumb] of [...thumbnails.children].entries()) {
      thumb.setAttribute('aria-pressed', String(position === index));
    }
  };

  if (outputs.length > 1) {
    for (const [index, item] of outputs.entries()) {
      const thumbnail = previewThumbnail(item.image, 46, 38);
      const control = button('', () => show(index));
      control.append(thumbnail, element('span', '', 'Part ' + item.part));
      thumbnails.append(control);
    }
    thumbnails.hidden = false;
  }
  show(selectedPart);
}

/**
 * @param {ImageInput | undefined} input
 * @param {AbortSignal} signal
 */
async function updatePreview(input, signal) {
  if (!input) return;
  const view = previewStage;
  const { steps, export: exportSettings } = snapshotRecipe();
  try {
    const result = await processInput(input, {
      kind: 'preview',
      steps: view === 'original' ? [] : steps,
      selections: input.selections,
      stopAt: view,
      includeOriginal: view !== 'original',
      exportSettings: view === 'final' ? exportSettings : undefined,
    }, signal);
    if (signal.aborted) {
      releaseImages(result);
      return;
    }
    if (view === 'final') input.resultStatus = result.issues.length
      ? (result.outputs.length ? 'Partial result' : 'No result')
      : result.outputs.length ? 'Ready' : null;
    renderPreview(result, input, view, exportSettings);
  } catch (error) {
    if (signal.aborted) return;
    renderPreview({ outputs: [], issues: [], status: (error instanceof Error ? error.message : String(error)) }, input, view, exportSettings);
  }
  renderInputs();
}

/**
 * @template {PreviewJob | ExportJob} Job
 * @param {ImageInput} input
 * @param {Job} job
 * @param {AbortSignal} [signal]
 * @returns {Promise<ImageResults[Job['kind']]>}
 */
async function processInput(input, job, signal) {
  try {
    const result = await processImage({ ...job, file: input.file }, signal);
    // Adding the source file preserves the job kind and its result type.
    return /** @type {ImageResults[Job['kind']]} */ (result);
  } catch (error) {
    if (error instanceof Error && 'sourceError' in error && error.sourceError && !signal?.aborted) input.error = error.message;
    throw error;
  }
}

/** @param {ImageInput | undefined} input */
async function startExtraction(input) {
  const step = extractionStep();
  if (!input || !step || openingEditor) return;
  openingEditor = true;
  const { steps } = snapshotRecipe();
  const key = extractionKey(steps, step.id);
  const existing = input.selections.get(step.id);
  chooseInput(input);
  let result;
  try {
    const upstream = steps.slice(0, steps.findIndex(item => item.id === step.id));
    result = await processInput(input, { kind: 'preview', steps: upstream, selections: input.selections });
    const currentStep = extractionStep();
    if (!inputs.includes(input) || currentStep?.id !== step.id || extractionKey(recipe.steps, step.id) !== key) return;
    if (!result.outputs.length) throw new Error(result.issues.map(issueText).join(' · ') || 'No image reached extraction.');
    openSelectionEditor({
      autoExportLabel: batchExport.selectionExportLabel(input),
      image: result.outputs[0].image,
      name: input.file.name,
      shapes: existing?.shapes ?? [],
      review: Boolean(existing?.shapes.length && existing.key !== key),
      commit: ({ shapes, skipped, next }) => {
        input.selections.set(step.id, { shapes, skipped, key });
        recipeChanged();
        batchExport.selectionSaved(input, skipped);
        if (next) {
          const index = inputs.indexOf(input);
          const candidates = [...inputs.slice(index + 1), ...inputs.slice(0, index)];
          const following = candidates.find(candidate => !candidate.error
            && ['Needs selections', 'Review selections'].includes(sourceStatus(candidate)));
          if (following) void startExtraction(following);
        }
      },
    });
    result = undefined; // The selection editor owns the bitmap until its dialog closes.
  } catch (error) {
    notify((error instanceof Error ? error.message : String(error)));
    renderInputs();
  } finally {
    releaseImages(result);
    openingEditor = false;
  }
}

byId('blank-recipe').onclick = () => replaceRecipe(makeRecipe());
byId('recipe-search').oninput = () => {
  renderRecipeLibrary();
  const list = byId('saved-recipes').parentElement;
  if (list) list.scrollTop = 0;
};
byId('recipe-search').onkeydown = event => {
  clearSearchOnEscape(event, byId('recipe-search'));
  navigateSearchResults(event, byId('recipe-library'), '.preset');
};
byId('undo-recipe').onclick = () => {
  if (!previousRecipe) return;
  const restore = previousRecipe;
  for (const input of inputs) {
    for (const step of recipe.steps) input.selections.delete(step.id);
  }
  recipe = restore;
  expandedSteps = new WeakSet();
  previousRecipe = null;
  previewStage = 'final';
  selectedPart = 0;
  renderRecipe();
  recipeChanged();
  byId('recipe-name').focus();
};
byId('recipe-name').oninput = () => {
  recipe.name = byId('recipe-name').value;
  persist();
};
byId('recipe-description').oninput = () => {
  recipe.description = byId('recipe-description').value;
  persist();
};
byId('download-mode').onclick = () => {
  recipe.export.downloadMode = recipe.export.downloadMode === 'zip' ? 'individual' : 'zip';
  updateDownloadMode();
  persist();
};
byId('auto-close').onclick = () => {
  const enabled = !isAutoClose();
  setAutoClose(enabled);
  if (enabled && inputs.length > 1) closeInputs(inputs.slice(0, -1));
  else renderInputs();
  persist();
};
byId('import-recipe').onclick = () => byId('recipe-file').click();
byId('recipe-file').onchange = async () => {
  const input = byId('recipe-file');
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const next = parseRecipe(await file.text());
    replaceRecipe(next);
    try {
      await rememberRecipe(next);
      notify('Recipe imported.');
    } catch {
      notify('Recipe imported for this session. Could not save it to browser storage.');
    }
  } catch (error) {
    notify('Recipe import failed. ' + (error instanceof Error ? error.message : String(error)));
  }
};
byId('export-recipe').onclick = () => {
  const json = new Blob([serializeRecipe(recipe)], { type: 'application/json' });
  const filename = safeName(recipe.name.trim() || 'recipe') + '.json';

  download(json, filename);
};
byId('save-recipe').onclick = async () => {
  const saveButton = /** @type {HTMLButtonElement} */ (byId('save-recipe'));
  saveButton.disabled = true;
  try {
    if (await rememberRecipe(recipe, { confirmOverwrite: true })) notify('Recipe saved.');
  } catch {
    notify('Could not save the recipe to browser storage.');
  } finally {
    saveButton.disabled = false;
  }
};
byId('open-images').onclick = () => byId('files').click();
byId('files').onchange = () => {
  const input = byId('files');
  void addFiles([...(input.files ?? [])]);
  input.value = '';
};
byId('preview-view').onchange = () => setPreview(byId('preview-view').value);
byId('add-step').onclick = () => {
  byId('step-search').value = '';
  renderLibrary();

  const dialog = byId('add-step-dialog');
  dialog.style.height = '';
  dialog.showModal();
  dialog.style.height = `${dialog.offsetHeight}px`;
};
byId('step-search').oninput = renderLibrary;
byId('step-search').onkeydown = event => {
  navigateSearchResults(event, byId('operations'), '.operation:not(:disabled)');
};
byId('add-step-dialog').addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.repeat) {
    event.preventDefault();
    return;
  }

  clearSearchOnEscape(event, byId('step-search'));
});
byId('cancel-add-step').onclick = () => byId('add-step-dialog').close();
const dropOverlay = byId('drop-overlay');
let fileDragDepth = 0;

function clearDropOverlay() {
  fileDragDepth = 0;
  dropOverlay.hidden = true;
}

window.addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  fileDragDepth++;
  dropOverlay.hidden = false;
});
window.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (event) => {
  if (!fileDragDepth) return;
  fileDragDepth--;
  if (!fileDragDepth || event.clientX <= 0 || event.clientY <= 0
      || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight) clearDropOverlay();
});
window.addEventListener('drop', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  clearDropOverlay();
  void addFiles([...event.dataTransfer.files]);
});

const workspace = /** @type {HTMLElement} */ (document.querySelector('.workspace'));
const drawerButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.drawer-button'));

/** @param {string} panelId */
function setDrawer(panelId, returnFocus = false) {
  const previous = workspace.dataset.drawer;
  workspace.dataset.drawer = panelId;
  byId('drawer-shade').hidden = !panelId;
  for (const control of drawerButtons) {
    const panel = control.getAttribute('aria-controls');
    control.setAttribute('aria-expanded', String(panel === panelId));
    if (panel === panelId) /** @type {HTMLElement} */ (byId(panel).querySelector('button:not([hidden]), input'))?.focus();
    else if (returnFocus && panel === previous) control.focus();
  }
}

for (const control of drawerButtons) {
  control.onclick = () => setDrawer(control.getAttribute('aria-controls') ?? '');
}
byId('drawer-shade').onclick = () => setDrawer('', true);
matchMedia('(max-width: 760px)').addEventListener('change', () => setDrawer(''));
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  clearDropOverlay();
  if (!document.querySelector('dialog[open], #color-picker:popover-open')) setDrawer('', true);
});

const themeModes = [
  { name: 'Automatic', value: 'auto', icon: '◐' },
  { name: 'Dark', value: 'dark', icon: '☾' },
  { name: 'Light', value: 'light', icon: '☀' },
];
const themeButton = byId('theme-mode');
let themeIndex = 0;

themeButton.onclick = () => {
  themeIndex = (themeIndex + 1) % themeModes.length;
  const theme = themeModes[themeIndex];
  const nextTheme = themeModes[(themeIndex + 1) % themeModes.length];
  const label = `Theme: ${theme.name}. Switch to ${nextTheme.name}.`;

  document.documentElement.dataset.theme = theme.value;
  themeButton.textContent = theme.icon;
  themeButton.title = label;
  themeButton.setAttribute('aria-label', label);
};

renderRecipeLibrary();
void restoreSavedRecipes();
renderRecipe();
renderInputs();
renderEmptyPreview();
