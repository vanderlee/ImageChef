import { polygonHasArea, shapePath } from '../images/images.js';

/**
 * @typedef {import('../images/images.js').SelectionShape} SelectionShape
 * @typedef {{image: ImageBitmap, name: string, shapes: SelectionShape[], review: boolean, autoExportLabel?: string, commit: (update: {shapes: SelectionShape[], skipped: boolean, next: boolean}) => void}} EditorOptions
 * @typedef {{image: ImageBitmap, shapes: SelectionShape[], review: boolean, commit: EditorOptions['commit'], tool: string, fitScale: number, draft?: SelectionShape | null, gesture?: {pointerId: number, x: number, y: number, left: number, top: number} | null, history: SelectionShape[][]}} EditorSession
 */

/**
 * @typedef {object} PageControls
 * @property {HTMLDialogElement} extract-dialog
 * @property {HTMLCanvasElement} extract-canvas
 * @property {HTMLInputElement} extract-zoom
 * @property {HTMLInputElement} extract-zoom-value
 * @property {HTMLButtonElement} finish-polygon
 * @property {HTMLButtonElement} undo-shape
 * @property {HTMLButtonElement} save-shapes
 * @property {HTMLButtonElement} save-next
 */

/**
 * @template {string} Id
 * @param {Id} id
 * @returns {Id extends keyof PageControls ? PageControls[Id] : HTMLElement}
 */
const byId = (id) => /** @type {Id extends keyof PageControls ? PageControls[Id] : HTMLElement} */ (document.getElementById(id));
const dialog = byId('extract-dialog');
const surface = byId('extract-canvas');
const viewport = byId('extract-viewport');
const zoom = byId('extract-zoom');
const zoomValue = byId('extract-zoom-value');
const drawing = /** @type {CanvasRenderingContext2D} */ (surface.getContext('2d'));
/** @type {EditorSession | null | undefined} */
let session;

/** @param {EditorOptions} options */
export function openSelectionEditor({ image, name, shapes, review, commit, autoExportLabel }) {
  session = { image, shapes: structuredClone(shapes), review, commit, tool: 'rectangle', history: [], fitScale: 1 };
  surface.width = image.width;
  surface.height = image.height;
  byId('extract-file').textContent = name + ' · ' + image.width + ' × ' + image.height;
  const hint = review
    ? 'The image framing changed. Review the old outlines, remove or redraw them, then save.'
    : 'Draw each region you want to keep. Use Pan and Zoom to position the image.';
  byId('extract-hint').textContent = autoExportLabel
    ? hint + ' Saving will export using ' + autoExportLabel + '.'
    : hint;
  dialog.showModal();
  setTool('rectangle');
  fit();
  update();
}

function fit() {
  if (!session) return;
  const scale = Math.min(viewport.clientWidth / surface.width, viewport.clientHeight / surface.height, 1);
  session.fitScale = scale;
  zoom.value = '100';
  zoomValue.value = zoom.value;
  resizeView();
  viewport.scrollTo(0, 0);
}

function resizeView() {
  if (!session) return;
  const scale = session.fitScale * Number(zoom.value) / 100;
  surface.style.width = surface.width * scale + 'px';
  surface.style.height = surface.height * scale + 'px';
}

/** @param {string} tool */
function setTool(tool) {
  if (!session) return;
  session.tool = tool;
  session.draft = null;
  session.gesture = null;
  surface.dataset.tool = tool;
  for (const button of byId('tools').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
  }
  update();
}

function drawShapes() {
  if (!session) return;
  drawing.clearRect(0, 0, surface.width, surface.height);
  drawing.drawImage(session.image, 0, 0);
  drawing.lineWidth = 2 * surface.width / Math.max(1, surface.getBoundingClientRect().width);
  const shapes = session.draft ? [...session.shapes, session.draft] : session.shapes;
  for (const [index, shape] of shapes.entries()) {
    if (shape.points.length < 2) continue;
    drawing.fillStyle = index === session.shapes.length ? '#cbb9ff42' : '#bdfcdb35';
    drawing.strokeStyle = index === session.shapes.length ? '#cbb9ff' : '#bdfcdb';
    shapePath(drawing, shape);
    drawing.fill();
    drawing.stroke();
  }
  if (session.draft?.tool === 'polygon') {
    for (const point of session.draft.points) {
      drawing.fillStyle = '#cbb9ff';
      drawing.beginPath();
      drawing.arc(point.x, point.y, drawing.lineWidth * 2, 0, Math.PI * 2);
      drawing.fill();
    }
  }
}

/** @param {SelectionShape} shape */
function validShape(shape) {
  if (shape.tool === 'rectangle') {
    const [start, end] = shape.points;
    return Math.abs(end.x - start.x) >= 1 && Math.abs(end.y - start.y) >= 1;
  }
  return polygonHasArea(shape.points, surface.width, surface.height);
}

/** @param {SelectionShape} shape */
function intersectsImage(shape) {
  if (shape.tool !== 'rectangle') return validShape(shape);
  return shape.points.some(point => point.x > 0) && shape.points.some(point => point.y > 0)
    && shape.points.some(point => point.x < surface.width) && shape.points.some(point => point.y < surface.height);
}

function update() {
  if (!session) return;
  drawShapes();
  byId('finish-polygon').disabled = session.draft?.tool !== 'polygon' || !validShape(session.draft);
  byId('undo-shape').disabled = !session.draft && !session.history.length;
  const saveAllowed = session.shapes.length > 0 && session.shapes.every(intersectsImage);
  byId('save-shapes').disabled = !saveAllowed;
  byId('save-next').disabled = !saveAllowed;
  const list = byId('shape-list');
  list.replaceChildren();
  for (const [index, shape] of session.shapes.entries()) {
    const button = document.createElement('button');
    button.textContent = 'Remove part ' + (index + 1) + (intersectsImage(shape) ? '' : ' (no area inside image)');
    button.onclick = () => {
      if (session) changeShapes(session.shapes.filter((_, partIndex) => partIndex !== index));
    };
    list.append(button);
  }
}

/** @param {SelectionShape[]} shapes */
function changeShapes(shapes) {
  if (!session) return;
  session.history.push(session.shapes);
  session.shapes = shapes;
  update();
}

/** @param {PointerEvent} event */
function pointAt(event) {
  const bounds = surface.getBoundingClientRect();
  return {
    x: Math.min(surface.width, Math.max(0, (event.clientX - bounds.left) * surface.width / bounds.width)),
    y: Math.min(surface.height, Math.max(0, (event.clientY - bounds.top) * surface.height / bounds.height)),
  };
}

surface.addEventListener('pointerdown', (event) => {
  if (!session || session.gesture || event.button !== 0) return;
  const point = pointAt(event);
  if (session.tool === 'polygon') {
    session.draft ??= { tool: 'polygon', points: [] };
    session.draft.points.push(point);
    update();
    return;
  }

  surface.setPointerCapture(event.pointerId);
  session.gesture = {
    pointerId: event.pointerId, x: event.clientX, y: event.clientY,
    left: viewport.scrollLeft, top: viewport.scrollTop,
  };
  if (session.tool === 'pan') return;
  session.draft = { tool: session.tool, points: [point, point] };
  drawShapes();
});

surface.addEventListener('pointermove', (event) => {
  const gesture = session?.gesture;
  if (!session || !gesture || gesture.pointerId !== event.pointerId) return;
  if (session.tool === 'pan') {
    viewport.scrollTo(gesture.left + gesture.x - event.clientX, gesture.top + gesture.y - event.clientY);
    return;
  }
  const draft = session.draft;
  if (!draft) return;
  const point = pointAt(event);
  if (session.tool === 'rectangle') draft.points[1] = point;
  else draft.points.push(point);
  drawShapes();
});

surface.addEventListener('pointerup', (event) => {
  if (session?.gesture?.pointerId !== event.pointerId) return;
  session.gesture = null;
  const draft = session.draft;
  session.draft = null;
  if (draft?.tool === 'rectangle') draft.points[1] = pointAt(event);
  if (draft && validShape(draft)) changeShapes([...session.shapes, draft]);
  else update();
});

surface.addEventListener('lostpointercapture', () => {
  if (!session?.gesture) return;
  session.gesture = null;
  session.draft = null;
  update();
});

function save({ skipped = false, next = false } = {}) {
  if (!session) return;
  const { commit, shapes } = session;
  dialog.close();
  commit({ shapes, skipped, next });
}

byId('tools').addEventListener('click', (event) => {
  if (event.target instanceof HTMLElement && event.target.dataset.tool) setTool(event.target.dataset.tool);
});
byId('fit-extract').onclick = fit;
function updateZoom() {
  zoomValue.value = zoom.value;
  resizeView();
  drawShapes();
}
zoom.oninput = updateZoom;
zoomValue.onchange = () => {
  if (Number.isFinite(zoomValue.valueAsNumber)) zoom.value = zoomValue.value;
  updateZoom();
};
byId('undo-shape').onclick = () => {
  if (!session) return;
  if (session.draft?.tool === 'polygon' && session.draft.points.length > 1) session.draft.points.pop();
  else if (session.draft) session.draft = null;
  else session.shapes = session.history.pop() ?? session.shapes;
  update();
};
byId('finish-polygon').onclick = () => {
  if (!session) return;
  const shape = session.draft;
  if (!shape) return;
  session.draft = null;
  changeShapes([...session.shapes, shape]);
};
byId('save-shapes').onclick = () => save();
byId('save-next').onclick = () => save({ next: true });
byId('skip-image').onclick = () => save({ skipped: true });
byId('close-extract').onclick = () => dialog.close();
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  session?.image.close();
  session = null;
  surface.width = 1;
  surface.height = 1;
});
