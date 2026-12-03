import { operations, presets, defaultPreset, exportFields, exportFieldVisible, makeStep, makeRecipe, parseRecipe, serializeRecipe, nextId } from '../recipes/recipes.js';
import { deleteSavedRecipe, openRecipeLibrary, readSavedRecipes, writeSavedRecipe } from '../recipes/library.js';
import { canvas, isAnimated, extractionKey, selectionStatus } from '../images/images.js';
import { processImage, releaseImages } from '../images/pipeline.js';
import { openSelectionEditor } from './selection-editor.js';
import { createColorField } from './color-picker.js';
import { download, makeZip, outputName, safeName } from '../export/downloads.js';

const byId = (id) => document.getElementById(id);
// Keep the existing storage key so drafts can migrate across recipe versions.
const storageKey = 'imagechef.recipe.v1';
let autoDownload = true;
let recipe = restoreRecipe();
let previousRecipe;
const savedRecipes = new Map();
const recipeLibrary = openRecipeLibrary();
const trashIcon = '<path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7"/>';
const inputs = [];
let selectedInput;
let previewStage = 'final';
let selectedPart = 0;
let actualSize = false;
let soloPreviewSide;
let previewController;
let previewTimer;
let displayedPreview;
let exportController;
let pendingExport;
const autoExportQueue = [];
const watermarkLoads = new WeakMap();
let expandedSteps = new WeakSet();
let noticeTimer;
let openingEditor = false;

function restoreRecipe() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return makeRecipe(defaultPreset);
    const restored = parseRecipe(saved);
    autoDownload = JSON.parse(saved).autoDownload !== false;
    persist(restored);
    return restored;
  } catch {
    return makeRecipe(defaultPreset);
  }
}

function persist(draft = recipe) {
  try {
    const saved = JSON.parse(serializeRecipe(draft));
    localStorage.setItem(storageKey, JSON.stringify({ ...saved, autoDownload }));
  } catch {
    // The recipe remains usable when browser storage is blocked or full.
  }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function button(label, action, className, disabled = false) {
  const control = element('button', className, label);
  control.type = 'button';
  control.disabled = disabled;
  control.addEventListener('click', action);
  return control;
}

function stepIconButton(label, icon, action, disabled = false) {
  const control = button(undefined, action, 'step-icon', disabled);
  control.setAttribute('aria-label', label);
  control.title = label;
  control.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
    + ' stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + icon + '</svg>';
  return control;
}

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
      if (!savedRecipes.has(entry.name)) savedRecipes.set(entry.name, entry);
    }

    renderRecipeLibrary();
  } catch {
    notify('Could not load saved recipes from browser storage.');
  }
}

async function rememberRecipe(draft) {
  const name = draft.name.trim() || 'Untitled recipe';
  const entry = { name, source: serializeRecipe(draft), description: draft.description };

  try {
    await writeSavedRecipe(await recipeLibrary, entry);
  } finally {
    savedRecipes.set(name, entry);
    renderRecipeLibrary();
  }
}

function loadLibraryRecipe(next) {
  replaceRecipe(next);

  const search = byId('recipe-search');
  if (search.value) {
    search.value = '';
    search.focus();
    renderRecipeLibrary();
  }
}

function confirmRecipeDeletion(name) {
  confirmRemoval('Delete recipe?', `Delete “${name}” from this browser?`, 'Delete', async () => {
    try {
      await deleteSavedRecipe(await recipeLibrary, name);
    } catch {
      notify('Could not delete the recipe from browser storage.');
      return;
    }

    savedRecipes.delete(name);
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

  for (const [label, { source, description }] of savedRecipes) {
    const score = scoreMatch(`${label} ${description}`);
    if (!Number.isFinite(score)) continue;

    const control = button(label, () => loadLibraryRecipe(parseRecipe(source)), 'preset saved-recipe');
    control.title = description;
    const remove = stepIconButton('Delete ' + label, trashIcon, () => confirmRecipeDeletion(label));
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

function makeSearchScorer(query) {
  const terms = query.match(/[\p{L}\p{N}]+/gu);
  if (!terms) return text => text.toLowerCase().includes(query) ? 0 : Infinity;

  return text => {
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

function clearSearchOnEscape(event, search) {
  if (event.key !== 'Escape' || event.isComposing || !search.value) return;

  event.preventDefault();
  search.value = '';
  search.dispatchEvent(new Event('input', { bubbles: true }));
}

function navigateSearchResults(event, results, resultSelector) {
  if (event.isComposing || !['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;

  const highlighted = results.querySelector('[aria-current="true"]');
  if (!highlighted) return;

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
        ? error.message + ' Still using ' + step.watermark.name + '.'
        : error.message;
    }
  }

  picker.addEventListener('change', () => {
    void loadImage([...picker.files]);
    picker.value = '';
  });
  for (const type of ['dragenter', 'dragover', 'drop']) {
    label.addEventListener(type, event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      clearDropOverlay();
      event.dataTransfer.dropEffect = 'copy';
      label.classList.toggle('dragging', type !== 'drop');
      if (type === 'drop') void loadImage([...event.dataTransfer.files]);
    });
  }
  label.addEventListener('dragleave', event => {
    if (!label.contains(event.relatedTarget)) label.classList.remove('dragging');
  });
  label.append(status, picker);
  controls.append(label, remove);
  return controls;
}

function renderFields(definitions, values, onChange, visible = () => true) {
  const fields = document.createDocumentFragment();
  let opacityControl;
  let opacitySlider;
  for (const [key, field] of Object.entries(definitions)) {
    if (!visible(key)) continue;
    if (!field.options && typeof field.value === 'string') {
      const readOpacity = key === 'color' && typeof values.opacity === 'number' ? () => values.opacity : undefined;
      fields.append(createColorField(key, field.label, values[key] ?? field.value, (color, opacity) => {
        values[key] = color;
        if (readOpacity) {
          values.opacity = opacity;
          opacityControl.value = opacity;
          opacitySlider.value = opacity;
        }
        onChange(key);
      }, readOpacity));
      continue;
    }
    let label = element('label', 'field');
    const control = document.createElement(field.options ? 'select' : 'input');
    if (field.options) {
      for (const option of field.options) {
        const names = { png: 'PNG', webp: 'WebP', jpeg: 'JPEG', margins: 'Add margins', fixed: 'Fit to canvas',
          transparency: 'Transparency', color: 'Specific color', auto: 'Auto-detect',
          paper: 'White Paper', matte: 'Existing Alpha Matte',
          levels: 'Per-channel levels', ordered: 'Ordered (Bayer 4×4)', floydSteinberg: 'Floyd–Steinberg' };
        const exportNames = { browser: 'Browser default', nearLossless: 'Near-lossless', size: 'File size', psnr: 'PSNR' };
        const display = names[option] ?? exportNames[option] ?? (key === 'rotation' ? option + '°'
          : option.charAt(0).toUpperCase() + option.slice(1));
        control.add(new Option(display, option));
      }
    } else if (typeof field.value === 'number') {
      control.type = 'number';
      control.min = field.min;
      control.max = field.max;
      control.step = '1';
    } else {
      control.type = 'checkbox';
    }
    control.dataset.setting = key;
    control.value = values[key];
    control.checked = values[key] === true;

    let slider;
    if (control.type === 'number' && (field.sliderMax || field.max - field.min <= 500)) {
      label = element('div', 'field');
      slider = element('input');
      slider.type = 'range';
      slider.min = control.min;
      slider.max = field.sliderMax ?? field.max;
      slider.step = control.step;
      slider.value = control.value;
      slider.setAttribute('aria-label', field.label + ' slider');
      control.setAttribute('aria-label', field.label);

      slider.addEventListener('input', () => {
        control.value = slider.value;
        values[key] = control.valueAsNumber;
        onChange(key);
      });
    }

    control.addEventListener('change', () => {
      let value = control.value;
      if (control.type === 'checkbox') value = control.checked;
      if (control.type === 'number') {
        value = Number.isFinite(control.valueAsNumber) ? Math.round(control.valueAsNumber) : values[key];
        value = Math.min(field.max, Math.max(field.min, value));
        control.value = value;
        if (slider) slider.value = value;
      }
      values[key] = value;
      onChange(key);
    });
    if (slider) {
      if (key === 'opacity') {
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

function linkResizeBounds(fields, settings, widthKey, heightKey, lockKey, label) {
  const width = fields.querySelector('[data-setting="' + widthKey + '"]');
  const height = fields.querySelector('[data-setting="' + heightKey + '"]');
  const widthField = width.closest('.field');
  const heightField = height.closest('.field');
  const widthSlider = widthField.querySelector('[type="range"]');
  const heightSlider = heightField.querySelector('[type="range"]');
  const row = element('div', 'resize-bounds');
  let ratio = settings[widthKey] / settings[heightKey];

  const lock = button('', () => {
    settings[lockKey] = !settings[lockKey];
    ratio = settings[widthKey] / settings[heightKey];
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

  return (key) => {
    if (!settings[lockKey] || (key !== widthKey && key !== heightKey)) return;
    const minWidth = Math.max(Number(width.min), Number(height.min) * ratio);
    const maxWidth = Math.min(Number(width.max), Number(height.max) * ratio);
    const requestedWidth = key === widthKey ? settings[widthKey] : settings[heightKey] * ratio;
    const linkedWidth = Math.min(maxWidth, Math.max(minWidth, requestedWidth));
    settings[widthKey] = Math.round(linkedWidth);
    settings[heightKey] = Math.round(linkedWidth / ratio);
    width.value = settings[widthKey];
    height.value = settings[heightKey];
    if (widthSlider) widthSlider.value = width.value;
    if (heightSlider) heightSlider.value = height.value;
  };
}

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
  let draggedIndex;
  let dropIndex;

  list.ondragleave = (event) => {
    if (!list.contains(event.relatedTarget)) placeholder.remove();
  };
  placeholder.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  placeholder.addEventListener('drop', (event) => {
    event.preventDefault();
    placeholder.remove();
    moveStep(event.dataTransfer.getData('application/x-imagechef-step'), dropIndex);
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
      if (draggedIndex === undefined || !event.dataTransfer.types.includes('application/x-imagechef-step')) return;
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
      const id = event.dataTransfer.getData('application/x-imagechef-step');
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
      byId('steps').children[index].querySelector('[data-action="toggle"]').focus();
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
        const showPixels = !usesPercentage || (canLimit && step.settings.limitOutputSize);
        const linkedFields = [];
        const fields = renderFields(operation.fields, step.settings, (key) => {
          for (const updateBounds of linkedFields) updateBounds(key);
          if (step.type === 'trim') delete step.settings.threshold;
          if (key === 'mode' || key === 'units' || key === 'limitOutputSize'
            || (step.type === 'posterize' && (key === 'palette' || key === 'dithering'))) {
            drawSettings();
            settings.querySelector('[data-setting="' + key + '"]').focus();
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

function confirmStepRemoval(step) {
  const message = 'Remove the ' + operations[step.type].name + ' step from this recipe?';
  confirmRemoval('Remove step?', message, 'Remove', () => {
    const index = recipe.steps.indexOf(step);
    if (index === -1) return;

    recipe.steps.splice(index, 1);
    for (const input of inputs) input.selections.delete(step.id);
    renderRecipe();
    recipeChanged();

    (byId('steps').children[Math.min(index, recipe.steps.length - 1)]?.querySelector('button:not(:disabled)')
      ?? byId('add-step'))?.focus();
  });
}

function renderExportSettings() {
  const settings = byId('export-settings');
  settings.replaceChildren(renderFields(exportFields, recipe.export, (key) => {
    if (['format', 'webpMode', 'webpGoal', 'jpegGoal', 'pngFlatten', 'webpAutoFilter', 'webpAlphaCompression'].includes(key)) {
      renderExportSettings();
      settings.querySelector('[data-setting="' + key + '"]').focus();
    }
    recipeChanged();
  }, key => exportFieldVisible(key, recipe.export)));
}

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

function setPreview(stage) {
  previewStage = stage;
  selectedPart = 0;
  soloPreviewSide = undefined;
  byId('preview-view').value = stage;
  updateStepPreviewButtons();
  schedulePreview();
}

function updateStepPreviewButtons() {
  for (const control of byId('steps').querySelectorAll('[data-preview-step]')) {
    control.setAttribute('aria-pressed', String(control.dataset.previewStep === previewStage));
  }
}

function renderInputs() {
  byId('export').disabled = !inputs.length || Boolean(exportController);
  const draw = byId('steps').querySelector('.draw-selections');
  if (draw) draw.disabled = !selectedInput || Boolean(selectedInput.error);
  const list = byId('input-list');
  const focused = list.contains(document.activeElement)
    ? { id: document.activeElement.closest('.input-row')?.dataset.id, action: document.activeElement.dataset.action }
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
    const remove = button('×', () => {
      closeInputs([input]);
      const focusedTab = list.querySelector('[aria-current="true"]');
      (focusedTab ?? byId('open-images')).focus();
    });
    remove.dataset.action = 'remove';
    remove.setAttribute('aria-label', 'Remove ' + input.file.name);
    row.append(remove);
    list.append(row);
    if (focused?.id === input.id) {
      (row.querySelector('[data-action="' + focused.action + '"]') ?? choose).focus();
    }
  }
}

function closeInputs(closed) {
  if (!closed.length) return;
  const selectedIndex = inputs.indexOf(selectedInput);
  const closedSet = new Set(closed);
  const next = inputs.slice(selectedIndex + 1).find(input => !closedSet.has(input))
    ?? inputs.slice(0, selectedIndex).findLast(input => !closedSet.has(input));
  for (let index = inputs.length - 1; index >= 0; index--) {
    if (closedSet.has(inputs[index])) inputs.splice(index, 1);
  }
  if (closedSet.has(selectedInput)) chooseInput(next);
  else renderInputs();
}

function chooseInput(input) {
  selectedInput = input;
  selectedPart = 0;
  actualSize = false;
  soloPreviewSide = undefined;
  renderInputs();
  schedulePreview();
}

async function addFiles(files) {
  if (!files.length) return;
  const added = files.map(file => ({ id: nextId(), file, selections: new Map() }));
  inputs.push(...added);
  if (!selectedInput) chooseInput(added[0]);
  else renderInputs();
  if (autoDownload) {
    const extraction = extractionStep();
    if (extraction) {
      for (const input of added) input.autoExportOnSelection = extraction.id;
    } else {
      queueAutoExport(added);
    }
  }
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

function issueText(issue) {
  return (issue.part ? 'Part ' + issue.part + ' · ' : '') + operations[issue.type].name + ' — ' + issue.message;
}

function previewThumbnail(image, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const thumbnail = canvas(width, height);
  thumbnail.classList.add('checker');
  thumbnail.getContext('2d').drawImage(image, 0, 0, width, height);
  return thumbnail;
}

function comparisonLabel(label, className, image, select) {
  const card = button('', select, 'comparison-label ' + className);
  card.setAttribute('aria-label', 'View full ' + label.toLowerCase() + ' image');
  const thumbnail = previewThumbnail(image, 168, 112);
  thumbnail.setAttribute('aria-hidden', 'true');
  card.append(element('span', '', label), thumbnail);
  return card;
}

function showPreviewCanvas(original, item, stageName, compare) {
  const frame = element('div', 'comparison');
  const stage = byId('preview-stage');
  const setFrameSize = (image) => {
    const width = image?.width ?? Math.max(original.width, item.image.width);
    const height = image?.height ?? Math.max(original.height, item.image.height);
    frame.style.setProperty('--image-width', width + 'px');
    frame.style.setProperty('--image-height', height + 'px');
  };
  setFrameSize(compare ? null : item.image);

  const addImage = (bitmap, label, side) => {
    const layer = element('div', 'comparison-layer ' + side);
    const image = canvas(bitmap.width, bitmap.height);
    image.getContext('2d').drawImage(bitmap, 0, 0);
    image.classList.add('checker');
    image.setAttribute('role', 'img');
    image.setAttribute('aria-label', label);
    image.style.setProperty('--canvas-width', image.width + 'px');
    image.style.setProperty('--canvas-ratio', image.width / image.height);
    layer.append(image);
    frame.append(layer);
  };

  const outputLabel = stageName + (item.part ? ' part ' + item.part : '');
  if (compare && original !== item.image) {
    addImage(original, 'Original', 'before');
    addImage(item.image, outputLabel, 'after');
  } else {
    addImage(item.image, outputLabel, '');
  }
  if (compare) {
    const line = element('div', 'comparison-line');
    line.setAttribute('aria-hidden', 'true');
    line.append(element('span', '', '‹ ›'));
    const split = element('input', 'comparison-range');
    split.type = 'range';
    split.min = 0;
    split.max = 100;
    split.value = 50;
    split.setAttribute('aria-label', 'Original and processed comparison split');
    const updateSplit = () => frame.style.setProperty('--split', split.value + '%');
    split.addEventListener('input', updateSplit);
    split.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse') return;
      const bounds = frame.getBoundingClientRect();
      split.value = (event.clientX - bounds.left) / bounds.width * 100;
      updateSplit();
    });

    let activeThumbnail;
    const soloControls = element('div', 'comparison-controls');
    const soloLabel = element('span', '');
    const back = button('Back to split view', () => {
      soloPreviewSide = undefined;
      delete frame.dataset.solo;
      setFrameSize();
      activeThumbnail.focus({ preventScroll: true });
    });
    soloControls.append(soloLabel, back);
    const showFull = (side, label, image, control) => {
      soloPreviewSide = side;
      activeThumbnail = control;
      soloLabel.textContent = label;
      frame.dataset.solo = side;
      setFrameSize(image);
    };
    const selectFull = (side, label, image, event) => {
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

function renderPreview(result, input, view, exportSettings) {
  const stage = resetStage();
  displayedPreview = result;
  stage.setAttribute('aria-busy', 'false');
  const details = byId('preview-details');
  const extractionRequired = ['Needs selections', 'Review selections', 'Skipped'].includes(result.status);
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
          if (exportSettings.closeAfterExport && outputs.length === 1 && !result.issues.length && !result.status) {
            closeInputs([input]);
          }
        } catch (error) {
          notify(error.message);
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

async function updatePreview(input, signal) {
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
    renderPreview({ outputs: [], issues: [], status: error.message }, input, view, exportSettings);
  }
  renderInputs();
}

async function processInput(input, job, signal) {
  try {
    return await processImage({ ...job, file: input.file }, signal);
  } catch (error) {
    if (error.sourceError && !signal?.aborted) input.error = error.message;
    throw error;
  }
}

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
      image: result.outputs[0].image,
      name: input.file.name,
      shapes: existing?.shapes ?? [],
      review: Boolean(existing?.shapes.length && existing.key !== key),
      commit: ({ shapes, skipped, next }) => {
        input.selections.set(step.id, { shapes, skipped, key });
        recipeChanged();
        if (!skipped && input.autoExportOnSelection === step.id) {
          delete input.autoExportOnSelection;
          queueAutoExport([input]);
        }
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
    notify(error.message);
    renderInputs();
  } finally {
    releaseImages(result);
    openingEditor = false;
  }
}

function setBatchFeedback(message) {
  byId('batch-feedback').textContent = message;
}

function startExportProgress(total) {
  const controller = new AbortController();
  exportController = controller;
  byId('export-progress').max = total;
  byId('export-progress').value = 0;
  byId('progress-wrap').hidden = false;
  byId('export').disabled = true;
  return controller;
}

function finishExportProgress() {
  exportController = null;
  byId('progress-wrap').hidden = true;
  renderInputs();
  runNextAutoExport();
}

function queueAutoExport(added) {
  autoExportQueue.push({
    batch: added.map(input => ({ input, selections: structuredClone(input.selections) })),
    snapshot: snapshotRecipe(),
  });
  runNextAutoExport();
}

function runNextAutoExport() {
  if (exportController || byId('export-dialog').open) return;
  while (autoExportQueue.length) {
    const { batch, snapshot } = autoExportQueue.shift();
    const remaining = batch.filter(({ input }) => inputs.includes(input));
    if (remaining.length) {
      void exportBatch(remaining, snapshot, { automatic: true });
      return;
    }
  }
}

async function exportBatch(batch, snapshot, { automatic = false } = {}) {
  const controller = startExportProgress(batch.length);
  const { signal } = controller;
  const ready = [];
  const issues = [];
  const reserved = new Set();
  const completed = [];
  try {
    for (const [index, { input, selections }] of batch.entries()) {
      signal.throwIfAborted();
      setBatchFeedback('Processing ' + (index + 1) + ' of ' + batch.length + ' · ' + input.file.name);
      const issueCount = issues.length;
      const outputCount = ready.length;
      const prefix = input.file.name + ' — ';
      try {
        const extraction = snapshot.steps.find(step => step.enabled && step.type === 'extract');
        const status = extraction && selectionStatus(selections.get(extraction.id), snapshot.steps, extraction.id);
        if (status === 'Skipped') {
          issues.push(prefix + status);
          continue;
        }
        const result = await processInput(input, {
          kind: 'export', steps: snapshot.steps, selections, exportSettings: snapshot.export,
        }, signal);
        if (result.status) issues.push(prefix + result.status);
        for (const issue of result.issues) issues.push(prefix + issueText(issue));
        for (const { part, blob, error } of result.outputs) {
          if (error !== undefined) issues.push(prefix + (part ? 'Part ' + part + ' · ' : '') + error);
          else ready.push({ blob, name: outputName(input.file.name, part, snapshot.export.format, reserved) });
        }
        if (snapshot.export.closeAfterExport && ready.length > outputCount && issues.length === issueCount) {
          completed.push(input);
        }
      } catch (error) {
        signal.throwIfAborted();
        issues.push(prefix + error.message);
      } finally {
        byId('export-progress').value = index + 1;
      }
    }
    signal.throwIfAborted();
    if (automatic) {
      if (issues.length) {
        const issueList = byId('auto-export-issues');
        issueList.append(...issues.map(issue => element('li', '', issue)));
        issueList.parentElement.hidden = false;
        issueList.parentElement.open = true;
      }
      if (ready.length) await deliver(ready, snapshot.name, signal, completed);
      else setBatchFeedback('No images are ready to export.');
    } else if (issues.length) {
      showExportSummary(ready, issues, snapshot.name, completed);
    } else {
      await deliver(ready, snapshot.name, signal, completed);
    }
  } catch (error) {
    setBatchFeedback(signal.aborted ? 'Export cancelled.' : error.message);
  } finally {
    finishExportProgress();
  }
}

function showExportSummary(files, issues, name, completed) {
  pendingExport = { files, name, completed };
  byId('export-summary').textContent = files.length
    ? files.length + ' ready · ' + issues.length + ' skipped or incomplete'
    : 'No images are ready to export.';
  byId('included-files').replaceChildren(...files.map(file => element('li', '', file.name)));
  byId('export-issues').replaceChildren(...issues.map(issue => element('li', '', issue)));
  byId('download-ready').disabled = !files.length;
  byId('download-ready').hidden = !files.length;
  byId('dismiss-ready').textContent = files.length ? 'Cancel' : 'Close';
  byId('export-dialog').showModal();
  setBatchFeedback(byId('export-summary').textContent);
}

async function deliver(files, name, signal, completed) {
  signal.throwIfAborted();
  if (files.length === 1) {
    download(files[0].blob, files[0].name);
  } else {
    setBatchFeedback('Preparing ZIP…');
    const zip = await makeZip(files, signal);
    signal.throwIfAborted();
    download(zip, safeName(name.trim() || 'ImageChef') + '.zip');
  }
  closeInputs(completed);
  setBatchFeedback('Exported ' + files.length + (files.length === 1 ? ' image.' : ' images.'));
}

byId('blank-recipe').onclick = () => replaceRecipe(makeRecipe());
byId('recipe-search').oninput = () => {
  renderRecipeLibrary();
  byId('saved-recipes').parentElement.scrollTop = 0;
};
byId('recipe-search').onkeydown = event => {
  clearSearchOnEscape(event, event.currentTarget);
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
byId('recipe-name').oninput = (event) => {
  recipe.name = event.target.value;
  persist();
};
byId('recipe-description').oninput = (event) => {
  recipe.description = event.target.value;
  persist();
};
byId('import-recipe').onclick = () => byId('recipe-file').click();
byId('recipe-file').onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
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
    notify('Recipe import failed. ' + error.message);
  }
};
byId('export-recipe').onclick = () => {
  const json = new Blob([serializeRecipe(recipe)], { type: 'application/json' });
  const filename = safeName(recipe.name.trim() || 'recipe') + '.json';

  download(json, filename);
};
byId('save-recipe').onclick = async () => {
  try {
    await rememberRecipe(recipe);
    notify('Recipe saved.');
  } catch {
    notify('Could not save the recipe to browser storage.');
  }
};
byId('open-images').onclick = () => byId('files').click();
byId('files').onchange = (event) => {
  void addFiles([...event.target.files]);
  event.target.value = '';
};
byId('preview-view').onchange = (event) => setPreview(event.target.value);
byId('auto-download').checked = autoDownload;
byId('auto-download').onchange = (event) => {
  autoDownload = event.target.checked;
  if (!autoDownload) {
    autoExportQueue.length = 0;
    for (const input of inputs) delete input.autoExportOnSelection;
  }
  persist();
};
byId('export').onclick = () => {
  if (!inputs.length || exportController) return;
  const batch = inputs.map(input => ({ input, selections: structuredClone(input.selections) }));
  void exportBatch(batch, snapshotRecipe());
};
byId('cancel-export').onclick = () => exportController?.abort();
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
byId('dismiss-ready').onclick = () => byId('export-dialog').close();
byId('export-dialog').addEventListener('close', () => {
  pendingExport = null;
  runNextAutoExport();
});
byId('download-ready').onclick = async () => {
  const { files, name, completed } = pendingExport;
  byId('export-dialog').close();
  const controller = startExportProgress(1);
  try {
    await deliver(files, name, controller.signal, completed);
  } catch (error) {
    setBatchFeedback(controller.signal.aborted ? 'Export cancelled.' : error.message);
  } finally {
    finishExportProgress();
  }
};

const dropOverlay = byId('drop-overlay');
let fileDragDepth = 0;

function clearDropOverlay() {
  fileDragDepth = 0;
  dropOverlay.hidden = true;
}

window.addEventListener('dragenter', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  fileDragDepth++;
  dropOverlay.hidden = false;
});
window.addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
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
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  clearDropOverlay();
  void addFiles([...event.dataTransfer.files]);
});

const workspace = document.querySelector('.workspace');
const drawerButtons = [...document.querySelectorAll('.drawer-button')];

function setDrawer(panelId, returnFocus = false) {
  const previous = workspace.dataset.drawer;
  workspace.dataset.drawer = panelId;
  byId('drawer-shade').hidden = !panelId;
  for (const control of drawerButtons) {
    const panel = control.getAttribute('aria-controls');
    control.setAttribute('aria-expanded', String(panel === panelId));
    if (panel === panelId) byId(panel).querySelector('button:not([hidden]), input')?.focus();
    else if (returnFocus && panel === previous) control.focus();
  }
}

for (const control of drawerButtons) {
  control.onclick = () => setDrawer(control.getAttribute('aria-controls'));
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
