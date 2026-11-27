import { operations, presets, exportFields, makeStep, makeRecipe, parseRecipe, serializeRecipe, nextId } from './recipes.js';
import { canvas, decode, isAnimated, background, encode, extractionKey, selectionStatus, runRecipe } from './images.js';
import { openSelectionEditor } from './selection-editor.js';
import { download, makeZip, outputName, safeName } from './downloads.js';

const byId = (id) => document.getElementById(id);
// Keep the existing storage key so drafts can migrate across recipe versions.
const storageKey = 'imagechef.recipe.v1';
let recipe = restoreRecipe();
let previousRecipe;
const inputs = [];
let selectedInput;
let previewStage = 'final';
let selectedPart = 0;
let actualSize = false;
let previewController;
let previewTimer;
let exportController;
let pendingExport;
let noticeTimer;
let openingEditor = false;

function restoreRecipe() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return makeRecipe();
    const restored = parseRecipe(saved);
    persist(restored);
    return restored;
  } catch {
    return makeRecipe();
  }
}

function persist(draft = recipe) {
  try {
    localStorage.setItem(storageKey, serializeRecipe(draft));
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
  previewStage = 'final';
  selectedPart = 0;
  byId('recipe-name').value = recipe.name;
  renderRecipe();
  recipeChanged();
}

function renderPresets() {
  for (const preset of presets) {
    const card = button('', () => replaceRecipe(makeRecipe(preset)), 'preset ' + (preset.tone ?? ''));
    const icon = element('span', 'preset-icon', preset.icon ?? operations[preset.steps[0].type].icon);
    icon.setAttribute('aria-hidden', 'true');
    card.append(icon, element('span', '', preset.name), element('small', '', preset.description));
    byId('presets').append(card);
  }
}

function renderLibrary() {
  const library = byId('operations');
  library.replaceChildren();
  let group;
  for (const [type, operation] of Object.entries(operations)) {
    if (operation.group !== group) {
      group = operation.group;
      library.append(element('h3', 'operation-group', group));
    }
    const blocked = type === 'extract' && recipe.steps.some(step => step.type === 'extract');
    const control = button('', () => {
      const step = makeStep(type);
      recipe.steps.push(step);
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
}

function renderFields(definitions, values, onChange, visible = () => true) {
  const fields = document.createDocumentFragment();
  for (const [key, field] of Object.entries(definitions)) {
    if (!visible(key)) continue;
    const label = element('label', 'field');
    const control = document.createElement(field.options ? 'select' : 'input');
    if (field.options) {
      for (const option of field.options) {
        const names = { png: 'PNG', webp: 'WebP', jpeg: 'JPEG', margins: 'Add margins', fixed: 'Fit to canvas',
          transparency: 'Transparency', color: 'Specific color', auto: 'Auto-detect',
          levels: 'Per-channel levels', ordered: 'Ordered (Bayer 4×4)', floydSteinberg: 'Floyd–Steinberg' };
        const display = names[option] ?? (key === 'rotation' ? option + '°'
          : option.charAt(0).toUpperCase() + option.slice(1));
        control.add(new Option(display, option));
      }
    } else if (typeof field.value === 'number') {
      control.type = 'number';
      control.min = field.min;
      control.max = field.max;
      control.step = '1';
    } else {
      control.type = typeof field.value === 'boolean' ? 'checkbox' : 'color';
    }
    control.value = values[key];
    control.checked = values[key] === true;

    control.addEventListener('change', () => {
      let value = control.value;
      if (control.type === 'checkbox') value = control.checked;
      if (control.type === 'number') {
        value = Number.isFinite(control.valueAsNumber) ? Math.round(control.valueAsNumber) : values[key];
        value = Math.min(field.max, Math.max(field.min, value));
        control.value = value;
      }
      values[key] = value;
      onChange(key);
    });
    if (control.type === 'checkbox') label.append(control, element('span', '', field.label));
    else label.append(element('span', '', field.label), control);
    fields.append(label);
  }
  return fields;
}

function moveStep(id, target, action) {
  const index = recipe.steps.findIndex(step => step.id === id);
  if (index < 0 || index === target || target < 0 || target >= recipe.steps.length) return;
  const [step] = recipe.steps.splice(index, 1);
  recipe.steps.splice(target, 0, step);
  renderRecipe();
  recipeChanged();
  if (action) {
    const controls = byId('steps').children[target];
    const preferred = controls.querySelector('[data-action="' + action + '"]');
    (preferred.disabled ? controls.querySelector('button:not(:disabled)') : preferred)?.focus();
  }
}

function renderRecipe() {
  byId('undo-recipe').hidden = !previousRecipe;
  byId('empty-recipe').hidden = recipe.steps.length > 0;
  renderLibrary();
  const list = byId('steps');
  list.replaceChildren();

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
    });
    item.addEventListener('dragover', (event) => {
      if (!event.dataTransfer.types.includes('application/x-imagechef-step')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      item.classList.add('drop-target');
    });
    item.addEventListener('dragleave', () => item.classList.remove('drop-target'));
    item.addEventListener('drop', (event) => {
      item.classList.remove('drop-target');
      const id = event.dataTransfer.getData('application/x-imagechef-step');
      if (!id) return;
      event.preventDefault();
      moveStep(id, index);
    });
    heading.append(handle, element('strong', 'step-name', operation.name));

    const actions = element('div', 'step-buttons');
    const up = button('↑', () => moveStep(step.id, index - 1, 'up'), '', index === 0);
    const down = button('↓', () => moveStep(step.id, index + 1, 'down'), '', index === recipe.steps.length - 1);
    up.dataset.action = 'up';
    down.dataset.action = 'down';
    up.setAttribute('aria-label', 'Move ' + operation.name + ' up');
    down.setAttribute('aria-label', 'Move ' + operation.name + ' down');
    const toggle = button(step.enabled ? 'Disable' : 'Enable', () => {
      step.enabled = !step.enabled;
      renderRecipe();
      recipeChanged();
      byId('steps').children[index].querySelector('[data-action="toggle"]').focus();
    });
    toggle.dataset.action = 'toggle';
    toggle.setAttribute('aria-label', toggle.textContent + ' ' + operation.name);
    const remove = button('Remove', () => {
      recipe.steps.splice(index, 1);
      for (const input of inputs) input.selections.delete(step.id);
      renderRecipe();
      recipeChanged();
      (byId('steps').children[Math.min(index, recipe.steps.length - 1)]?.querySelector('button:not(:disabled)')
        ?? byId('operations').querySelector('button'))?.focus();
    });
    remove.setAttribute('aria-label', 'Remove ' + operation.name);
    actions.append(up, down, toggle, remove);
    if (step.enabled) actions.append(button('Preview', () => setPreview(step.id)));
    if (step.enabled && step.type === 'extract') {
      actions.append(button('Draw selections', () => startExtraction(selectedInput), 'draw-selections', !selectedInput));
    }

    item.append(heading, actions);
    if (Object.keys(operation.fields).length) {
      const settings = element('div', 'fields');
      const drawSettings = () => {
        settings.replaceChildren(renderFields(operation.fields, step.settings, (key) => {
          if (step.type === 'trim') delete step.settings.threshold;
          if (key === 'mode' || (step.type === 'posterize' && key === 'palette')) {
            drawSettings();
            settings.querySelector('select').focus();
          }
          recipeChanged();
        }, (key) => {
          if (step.type === 'trim') return key === 'mode' || step.settings.mode === 'color';
          if (step.type === 'posterize') return key !== 'levels' || step.settings.palette === 'levels';
          if (step.type !== 'pad' || key === 'mode') return true;
          return (key === 'width' || key === 'height') === (step.settings.mode === 'fixed');
        }));
      };
      drawSettings();
      item.append(settings);
    }
    list.append(item);
  }
  renderExportSettings();
  updatePreviewOptions();
}

function renderExportSettings() {
  const settings = byId('export-settings');
  settings.replaceChildren(renderFields(exportFields, recipe.export, (key) => {
    if (key === 'format') {
      renderExportSettings();
      settings.querySelector('select').focus();
    }
    recipeChanged();
  }, (key) => {
    if (key === 'quality') return recipe.export.format !== 'png';
    if (key === 'background') return recipe.export.format === 'jpeg';
    return true;
  }));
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
}

function setPreview(stage) {
  previewStage = stage;
  selectedPart = 0;
  byId('preview-view').value = stage;
  schedulePreview();
}

function renderInputs() {
  byId('input-count').textContent = inputs.length;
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
      const index = inputs.indexOf(input);
      inputs.splice(index, 1);
      if (selectedInput === input) chooseInput(inputs[Math.min(index, inputs.length - 1)]);
      else renderInputs();
      if (!inputs.length) byId('add-files').focus();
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

function chooseInput(input) {
  selectedInput = input;
  selectedPart = 0;
  actualSize = false;
  renderInputs();
  schedulePreview();
}

async function addFiles(files) {
  if (!files.length) return;
  const added = files.map(file => ({ id: nextId(), file, selections: new Map() }));
  inputs.push(...added);
  if (!selectedInput) chooseInput(added[0]);
  else renderInputs();
  for (const input of added) {
    input.animated = await isAnimated(input.file).catch(() => false);
  }
  renderInputs();
}

function resetStage() {
  const stage = byId('preview-stage');
  stage.replaceChildren();
  stage.classList.remove('checker', 'has-image');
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
  const icon = element('span', 'empty-icon', '▧');
  icon.setAttribute('aria-hidden', 'true');
  empty.append(icon, element('strong', '', 'Drop images here'), element('p', '', 'JPEG, PNG, WebP and other browser-supported images'),
    button('Choose images', () => byId('files').click(), 'primary'));
  stage.append(empty);
}

function issueText(issue) {
  return (issue.part ? 'Part ' + issue.part + ' · ' : '') + operations[issue.type].name + ' — ' + issue.message;
}

function showPreviewCanvas(item, stageName) {
  byId('preview-stage').replaceChildren(item.image);
  item.image.setAttribute('role', 'img');
  item.image.setAttribute('aria-label', stageName + (item.part ? ' part ' + item.part : ''));
  item.image.classList.toggle('actual-size', actualSize);
}

function renderPreview(result, input, view, exportSettings) {
  const stage = resetStage();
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
  stage.classList.add('checker', 'has-image');
  const outputs = view === 'final' && exportSettings.format === 'jpeg'
    ? result.outputs.map(item => ({ ...item, image: background(item.image, exportSettings.background) }))
    : result.outputs;
  selectedPart = Math.min(selectedPart, outputs.length - 1);
  const stageName = byId('preview-view').selectedOptions[0]?.textContent ?? 'Preview';
  const thumbnails = byId('preview-results');

  const show = (index) => {
    selectedPart = index;
    const item = outputs[index];
    showPreviewCanvas(item, stageName);
    const format = view === 'final' ? ' · ' + exportSettings.format.toUpperCase() : '';
    const issues = result.issues.length ? ' · ' + result.issues.map(issueText).join(' · ') : '';
    details.textContent = item.image.width + ' × ' + item.image.height + format
      + (input.animated ? ' · Animation shown as a still frame' : '') + issues;
    const zoomButton = button(actualSize ? 'Fit' : 'Actual size', () => {
      actualSize = !actualSize;
      zoomButton.textContent = actualSize ? 'Fit' : 'Actual size';
      item.image.classList.toggle('actual-size', actualSize);
    });
    details.append(zoomButton);
    if (view !== 'final') details.append(button('Final result', () => setPreview('final')));
    if (view === 'final') {
      details.append(button('Download image', async () => {
        try {
          const blob = await encode(item.image, exportSettings);
          download(blob, outputName(input.file.name, item.part, exportSettings.format));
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
      const thumbnail = canvas(46, 38);
      const scale = Math.min(46 / item.image.width, 38 / item.image.height);
      const width = item.image.width * scale;
      const height = item.image.height * scale;
      thumbnail.getContext('2d').drawImage(item.image, (46 - width) / 2, (38 - height) / 2, width, height);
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
  const steps = structuredClone(recipe.steps);
  const exportSettings = { ...recipe.export };
  try {
    const image = await decodeInput(input, signal);
    signal.throwIfAborted();
    const result = view === 'original'
      ? { outputs: [{ image, part: null }], issues: [] }
      : await runRecipe(image, steps, input.selections, { stopAt: view, signal });
    signal.throwIfAborted();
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

async function decodeInput(input, signal) {
  try {
    return await decode(input.file);
  } catch (error) {
    if (!signal?.aborted) input.error = error.message;
    throw error;
  }
}

async function startExtraction(input) {
  const step = extractionStep();
  if (!input || !step || openingEditor) return;
  openingEditor = true;
  const steps = structuredClone(recipe.steps);
  const key = extractionKey(steps, step.id);
  const existing = input.selections.get(step.id);
  chooseInput(input);
  try {
    const upstream = steps.slice(0, steps.findIndex(item => item.id === step.id));
    const image = await decodeInput(input);
    const result = await runRecipe(image, upstream, input.selections);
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
        if (next) {
          const index = inputs.indexOf(input);
          const candidates = [...inputs.slice(index + 1), ...inputs.slice(0, index)];
          const following = candidates.find(candidate => !candidate.error
            && ['Needs selections', 'Review selections'].includes(sourceStatus(candidate)));
          if (following) void startExtraction(following);
        }
      },
    });
  } catch (error) {
    notify(error.message);
    renderInputs();
  } finally {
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
}

async function exportBatch() {
  if (!inputs.length || exportController) return;
  const batch = inputs.map(input => ({ input, selections: structuredClone(input.selections) }));
  const snapshot = structuredClone(recipe);
  const controller = startExportProgress(batch.length);
  const { signal } = controller;
  const ready = [];
  const issues = [];
  const reserved = new Set();
  try {
    for (const [index, { input, selections }] of batch.entries()) {
      signal.throwIfAborted();
      setBatchFeedback('Processing ' + (index + 1) + ' of ' + batch.length + ' · ' + input.file.name);
      const prefix = input.file.name + ' — ';
      try {
        const extraction = snapshot.steps.find(step => step.enabled && step.type === 'extract');
        const status = extraction && selectionStatus(selections.get(extraction.id), snapshot.steps, extraction.id);
        if (status === 'Skipped') {
          issues.push(prefix + status);
          continue;
        }
        const image = await decodeInput(input, signal);
        const result = await runRecipe(image, snapshot.steps, selections, { signal });
        if (result.status) issues.push(prefix + result.status);
        for (const issue of result.issues) issues.push(prefix + issueText(issue));
        for (const output of result.outputs) {
          signal.throwIfAborted();
          try {
            const blob = await encode(output.image, snapshot.export);
            signal.throwIfAborted();
            ready.push({ blob, name: outputName(input.file.name, output.part, snapshot.export.format, reserved) });
          } catch (error) {
            signal.throwIfAborted();
            issues.push(prefix + (output.part ? 'Part ' + output.part + ' · ' : '') + error.message);
          }
        }
      } catch (error) {
        signal.throwIfAborted();
        issues.push(prefix + error.message);
      } finally {
        byId('export-progress').value = index + 1;
      }
    }
    signal.throwIfAborted();
    if (issues.length) showExportSummary(ready, issues, snapshot.name);
    else await deliver(ready, snapshot.name, signal);
  } catch (error) {
    setBatchFeedback(signal.aborted ? 'Export cancelled.' : error.message);
  } finally {
    finishExportProgress();
  }
}

function showExportSummary(files, issues, name) {
  pendingExport = { files, name };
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

async function deliver(files, name, signal) {
  signal.throwIfAborted();
  if (files.length === 1) {
    download(files[0].blob, files[0].name);
  } else {
    setBatchFeedback('Preparing ZIP…');
    const zip = await makeZip(files, signal);
    download(zip, safeName(name.trim() || 'ImageChef') + '.zip');
  }
  setBatchFeedback('Exported ' + files.length + (files.length === 1 ? ' image.' : ' images.'));
}

byId('blank-recipe').onclick = () => replaceRecipe(makeRecipe());
byId('undo-recipe').onclick = () => {
  if (!previousRecipe) return;
  const restore = previousRecipe;
  for (const input of inputs) {
    for (const step of recipe.steps) input.selections.delete(step.id);
  }
  recipe = restore;
  previousRecipe = null;
  previewStage = 'final';
  selectedPart = 0;
  byId('recipe-name').value = recipe.name;
  renderRecipe();
  recipeChanged();
  byId('recipe-name').focus();
};
byId('recipe-name').oninput = (event) => {
  recipe.name = event.target.value;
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
    notify('Recipe imported.');
  } catch (error) {
    notify('Recipe import failed. ' + error.message);
  }
};
byId('save-recipe').onclick = () => download(
  new Blob([serializeRecipe(recipe)], { type: 'application/json' }), safeName(recipe.name.trim() || 'recipe') + '.json',
);
byId('add-files').onclick = () => byId('files').click();
byId('files').onchange = (event) => {
  void addFiles([...event.target.files]);
  event.target.value = '';
};
byId('preview-view').onchange = (event) => setPreview(event.target.value);
byId('export').onclick = exportBatch;
byId('cancel-export').onclick = () => exportController?.abort();
byId('dismiss-ready').onclick = () => byId('export-dialog').close();
byId('export-dialog').addEventListener('close', () => { pendingExport = null; });
byId('download-ready').onclick = async () => {
  const { files, name } = pendingExport;
  byId('export-dialog').close();
  const controller = startExportProgress(1);
  try {
    await deliver(files, name, controller.signal);
  } catch (error) {
    setBatchFeedback(controller.signal.aborted ? 'Export cancelled.' : error.message);
  } finally {
    finishExportProgress();
  }
};

window.addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.body.classList.add('file-drop');
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('file-drop');
});
window.addEventListener('drop', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.body.classList.remove('file-drop');
  void addFiles([...event.dataTransfer.files]);
});

renderPresets();
byId('recipe-name').value = recipe.name;
renderRecipe();
renderInputs();
renderEmptyPreview();
