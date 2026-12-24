import { extractionKey, selectionStatus } from '../images/images.js';
import { download, outputName, packageZip, safeName } from '../export/downloads.js';

/**
 * @typedef {import('./app.js').ImageInput} ImageInput
 * @typedef {import('../recipes/recipes.js').Recipe} Recipe
 * @typedef {import('../export/downloads.js').DownloadFile} DownloadFile
 * @typedef {{input: ImageInput, selections: ImageInput['selections']}} BatchItem
 * @typedef {object} ExportControllerOptions
 * @property {ImageInput[]} inputs
 * @property {() => Recipe} snapshotRecipe
 * @property {(input: ImageInput, job: import('../images/pipeline.js').ExportJob, signal: AbortSignal) => Promise<import('../images/pipeline.js').ExportResult>} processInput
 * @property {(issue: import('../images/images.js').ImageIssue) => string} issueText
 * @property {(completed: ImageInput[]) => void} closeInputs
 * @property {() => boolean} isAutoClose
 * @property {() => void} onBatchFinished
 * @property {() => void} onPreferenceChanged
 */

const batchByteLimit = 512 * 1024 * 1024;

/** @param {string} text */
function listItem(text) {
  const item = document.createElement('li');
  item.textContent = text;
  return item;
}

/** @param {ExportControllerOptions} options */
export function createExportController({
  inputs, snapshotRecipe, processInput, issueText, closeInputs, isAutoClose, onBatchFinished, onPreferenceChanged,
}) {
  /** @param {string} id */
  const byId = id => /** @type {HTMLElement} */ (document.getElementById(id));
  const autoDownload = /** @type {HTMLButtonElement} */ (byId('auto-download'));
  const isAutoDownload = () => autoDownload.getAttribute('aria-checked') === 'true';
  /** @param {boolean} enabled */
  const setAutoDownload = (enabled) => {
    autoDownload.setAttribute('aria-checked', String(enabled));
    autoDownload.title = enabled
      ? 'Automatically download after upload. Switch to manual export.'
      : 'Manual export. Switch to automatically download after upload.';
  };
  const exportButton = /** @type {HTMLButtonElement} */ (byId('export'));
  const progress = /** @type {HTMLProgressElement} */ (byId('export-progress'));
  const dialog = /** @type {HTMLDialogElement} */ (byId('export-dialog'));
  const downloadReady = /** @type {HTMLButtonElement} */ (byId('download-ready'));

  /** @type {AbortController | null | undefined} */
  let exportController = null;
  /** @type {{files: DownloadFile[], snapshot: Recipe} | null | undefined} */
  let pendingExport = null;
  /** @type {{batch: BatchItem[], snapshot: Recipe}[]} */
  const autoExportQueue = [];
  /** @type {WeakMap<ImageInput, {snapshot: Recipe, stepId: string, key: string}>} */
  let pendingSelections = new WeakMap();

  autoDownload.onclick = () => {
    const enabled = !isAutoDownload();
    setAutoDownload(enabled);
    if (!enabled) {
      autoExportQueue.length = 0;
      pendingSelections = new WeakMap();
    }
    onPreferenceChanged();
  };
  exportButton.onclick = () => {
    if (!inputs.length || exportController) return;
    void exportBatch(captureBatch(inputs), snapshotRecipe());
  };
  byId('cancel-export').onclick = () => exportController?.abort();
  byId('dismiss-ready').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    pendingExport = null;
    runNextAutoExport();
  });
  downloadReady.onclick = async () => {
    if (!pendingExport) return;
    const { files, snapshot } = pendingExport;
    dialog.close();
    const controller = startExportProgress(1);
    try {
      await deliver(files, snapshot, controller.signal);
    } catch (error) {
      setBatchFeedback(controller.signal.aborted ? 'Export cancelled.' : /** @type {Error} */ (error).message);
    } finally {
      finishExportProgress();
    }
  };

  return {
    get autoDownload() { return isAutoDownload(); },
    set autoDownload(enabled) { setAutoDownload(enabled); },
    imagesAdded,
    recipeChanged,
    selectionExportLabel,
    selectionSaved,
    updateAvailability,
  };

  /** @param {ImageInput[]} added */
  function imagesAdded(added) {
    if (!isAutoDownload()) return;
    const snapshot = snapshotRecipe();
    const extraction = snapshot.steps.find(step => step.enabled && step.type === 'extract');
    if (extraction) {
      const pending = { snapshot, stepId: extraction.id, key: extractionKey(snapshot.steps, extraction.id) };
      for (const input of added) pendingSelections.set(input, pending);
      setBatchFeedback('Automatic export will use ' + automaticExportLabel(snapshot) + ' after selections are saved.');
    } else {
      queueAutoExport(added, snapshot);
    }
  }

  /** @param {Recipe['steps']} steps */
  function recipeChanged(steps) {
    const extraction = steps.find(step => step.enabled && step.type === 'extract');
    const key = extraction && extractionKey(steps, extraction.id);
    let cancelled = false;
    for (const input of inputs) {
      const pending = pendingSelections.get(input);
      if (pending && (pending.stepId !== extraction?.id || pending.key !== key)) {
        pendingSelections.delete(input);
        cancelled = true;
      }
    }
    if (cancelled) setBatchFeedback('Automatic export cancelled because the extraction changed. Export images when ready.');
  }

  /** @param {ImageInput} input */
  function selectionExportLabel(input) {
    const pending = pendingSelections.get(input);
    return pending ? automaticExportLabel(pending.snapshot) : '';
  }

  /**
   * @param {ImageInput} input
   * @param {boolean} skipped
   */
  function selectionSaved(input, skipped) {
    const pending = pendingSelections.get(input);
    if (!pending) return;
    pendingSelections.delete(input);
    if (!skipped) queueAutoExport([input], pending.snapshot);
    else setBatchFeedback('Automatic export skipped for ' + input.file.name + '.');
  }

  function updateAvailability() {
    exportButton.disabled = !inputs.length || Boolean(exportController);
  }

  /** @param {Recipe} snapshot */
  function automaticExportLabel(snapshot) {
    const name = snapshot.name.trim() || 'Untitled recipe';
    return name + ' (' + snapshot.export.format.toUpperCase() + ')';
  }

  /** @param {string} message */
  function setBatchFeedback(message) {
    byId('batch-feedback').textContent = message;
  }

  /** @param {number} total */
  function startExportProgress(total) {
    const controller = new AbortController();
    exportController = controller;
    progress.max = total;
    progress.value = 0;
    byId('progress-wrap').hidden = false;
    exportButton.disabled = true;
    return controller;
  }

  function finishExportProgress() {
    exportController = null;
    byId('progress-wrap').hidden = true;
    onBatchFinished();
    runNextAutoExport();
  }

  /**
   * @param {ImageInput[]} added
   * @returns {BatchItem[]}
   */
  function captureBatch(added) {
    return added.map(input => ({ input, selections: structuredClone(input.selections) }));
  }

  /**
   * @param {ImageInput[]} added
   * @param {Recipe} snapshot
   */
  function queueAutoExport(added, snapshot) {
    autoExportQueue.push({ batch: captureBatch(added), snapshot });
    runNextAutoExport();
  }

  function runNextAutoExport() {
    if (exportController || dialog.open) return;
    for (let next; (next = autoExportQueue.shift());) {
      const { batch, snapshot } = next;
      const remaining = batch.filter(({ input }) => inputs.includes(input));
      if (remaining.length) {
        void exportBatch(remaining, snapshot, { automatic: true });
        return;
      }
    }
  }

  /**
   * @param {BatchItem[]} batch
   * @param {Recipe} snapshot
   * @param {{automatic?: boolean}} [options]
   */
  async function exportBatch(batch, snapshot, { automatic = false } = {}) {
    const controller = startExportProgress(batch.length);
    const { signal } = controller;
    const ready = [];
    let remainingBytes = batchByteLimit;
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
          const result = await processInput(input, {
            kind: 'export', steps: snapshot.steps, selections, exportSettings: snapshot.export,
            outputByteLimit: remainingBytes,
          }, signal);
          if (result.byteLimitExceeded) {
            setBatchFeedback('Batch exceeds 512 MiB of encoded images. Export a smaller batch or download individual preview images.');
            return;
          }
          if (result.status) issues.push(prefix + result.status);
          for (const issue of result.issues) issues.push(prefix + issueText(issue));
          for (const output of result.outputs) {
            const { part, error } = output;
            if (error !== undefined) issues.push(prefix + (part ? 'Part ' + part + ' · ' : '') + error);
            else {
              remainingBytes -= output.blob.size;
              ready.push({ blob: output.blob, name: outputName(input.file.name, part, snapshot.export.format, reserved) });
            }
          }
        } catch (error) {
          signal.throwIfAborted();
          issues.push(prefix + /** @type {Error} */ (error).message);
        } finally {
          progress.value = index + 1;
        }
      }
      signal.throwIfAborted();
      if (automatic) {
        if (issues.length) {
          const issueList = byId('auto-export-issues');
          issueList.append(...issues.map(issue => listItem(issue)));
          const details = /** @type {HTMLDetailsElement} */ (issueList.parentElement);
          details.hidden = false;
          details.open = true;
        }
        if (ready.length) await deliver(ready, snapshot, signal);
        else setBatchFeedback('No images are ready to export.');
      } else if (issues.length) {
        showExportSummary(ready, issues, snapshot);
      } else {
        await deliver(ready, snapshot, signal);
      }
    } catch (error) {
      setBatchFeedback(signal.aborted ? 'Export cancelled.' : /** @type {Error} */ (error).message);
    } finally {
      finishExportProgress();
    }
  }

  /**
   * @param {DownloadFile[]} files
   * @param {string[]} issues
   * @param {Recipe} snapshot
   */
  function showExportSummary(files, issues, snapshot) {
    pendingExport = { files, snapshot };
    byId('export-summary').textContent = files.length
      ? files.length + ' ready · ' + issues.length + ' skipped or incomplete'
      : 'No images are ready to export.';
    byId('included-files').replaceChildren(...files.map(file => listItem(file.name)));
    byId('export-issues').replaceChildren(...issues.map(issue => listItem(issue)));
    downloadReady.disabled = !files.length;
    downloadReady.hidden = !files.length;
    byId('dismiss-ready').textContent = files.length ? 'Cancel' : 'Close';
    dialog.showModal();
    setBatchFeedback(byId('export-summary').textContent ?? '');
  }

  /**
   * @param {DownloadFile[]} files
   * @param {Recipe} snapshot
   * @param {AbortSignal} signal
   */
  async function deliver(files, snapshot, signal) {
    signal.throwIfAborted();
    if (snapshot.export.downloadMode === 'individual') {
      for (const file of files) download(file.blob, file.name);
    } else {
      setBatchFeedback('Preparing ZIP…');
      const zip = await packageZip(files, signal);
      signal.throwIfAborted();
      download(zip, safeName(snapshot.name.trim() || 'ImageChef') + '.zip');
    }
    if (isAutoClose()) closeInputs(inputs.slice(0, -1));
    setBatchFeedback('Exported ' + files.length + (files.length === 1 ? ' image.' : ' images.'));
  }
}
