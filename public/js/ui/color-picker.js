import ColorPicker from '../../vendor/colorpicker/colorpicker.mjs';

const popup = /** @type {HTMLElement} */ (document.getElementById('color-picker'));
const form = /** @type {HTMLFormElement} */ (popup.querySelector('form'));
const title = /** @type {HTMLHeadingElement} */ (popup.querySelector('h2'));
const widget = /** @type {HTMLElement} */ (document.getElementById('color-picker-widget'));
const picker = new ColorPicker(widget, {
  inlineFrame: false,
  alpha: true,
  colorFormat: '#HEX',
  parts: ['map', 'bar', 'preview', 'hex', 'hsv', 'rgb', 'alpha', 'lab', 'cmyk', 'swatches'],
  part: { map: { size: 128 }, bar: { size: 128 } },
});
widget.querySelector('.ui-colorpicker-map')?.setAttribute('aria-label', 'Saturation and brightness');
widget.querySelector('.ui-colorpicker-bar')?.setAttribute('aria-label', 'Hue');
widget.querySelector('.ui-colorpicker-hex-input')?.setAttribute('aria-label', 'Hex');
const hexAlpha = /** @type {HTMLElement} */ (widget.querySelector('.ui-colorpicker-hex-alpha'));
hexAlpha.hidden = true;
const alpha = /** @type {HTMLElement} */ (widget.querySelector('.ui-colorpicker-alpha'));
const alphaControls = alpha.querySelectorAll('input');
const opacityInput = alpha.querySelector('input[type="number"]');
opacityInput?.removeAttribute('aria-labelledby');
opacityInput?.setAttribute('aria-label', 'Opacity');
for (const part of ['hsv', 'rgb', 'lab', 'cmyk']) {
  for (const label of widget.querySelectorAll('.ui-colorpicker-' + part + ' label')) {
    label.nextElementSibling?.setAttribute('aria-label', part.toUpperCase() + ' ' + label.textContent);
  }
}
for (const swatch of /** @type {NodeListOf<HTMLElement>} */ (widget.querySelectorAll('.ui-colorpicker-swatch'))) {
  swatch.setAttribute('role', 'button');
  swatch.setAttribute('aria-label', swatch.title);
  swatch.tabIndex = 0;
  swatch.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    swatch.click();
  });
}

/** @type {{ trigger: HTMLButtonElement, swatch: HTMLSpanElement, commit: (color: string, opacity: number) => void } | undefined} */
let activeField;

function positionPopup() {
  if (!popup.matches(':popover-open') || !activeField) return;
  if (!activeField.trigger.getClientRects().length) {
    popup.hidePopover();
    return;
  }
  const swatch = activeField.swatch.getBoundingClientRect();
  const trigger = activeField.trigger.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = popup;
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = window.innerHeight;
  const gap = 8;
  const left = trigger.left - width - gap;
  const right = trigger.right + gap;
  const beside = left >= gap || right + width <= viewportWidth - gap;
  const x = beside ? (left >= gap ? left : right) : swatch.left;
  const y = beside ? swatch.top
    : trigger.bottom + height + gap <= viewportHeight - gap ? trigger.bottom + gap : trigger.top - height - gap;
  popup.style.left = Math.max(gap, Math.min(x, viewportWidth - width - gap)) + 'px';
  popup.style.top = Math.max(gap, Math.min(y, viewportHeight - height - gap)) + 'px';
}

form.querySelector('[data-cancel]')?.addEventListener('click', () => popup.hidePopover());
popup.addEventListener('toggle', () => {
  if (!popup.matches(':popover-open')) activeField = undefined;
});
window.addEventListener('resize', positionPopup);
document.addEventListener('scroll', positionPopup, { capture: true });
form.addEventListener('submit', event => {
  event.preventDefault();
  const color = picker.getColor().toLowerCase();
  const opacity = Math.round(parseInt(picker.getColor('#HEXA').slice(-2), 16) * 100 / 255);
  if (!activeField) return;
  const { commit } = activeField;
  popup.hidePopover();
  commit(color, opacity);
});

/**
 * @param {string} key
 * @param {string} label
 * @param {string} initialColor
 * @param {(color: string, opacity: number) => void} onChange
 * @param {() => number} [readOpacity]
 */
export function createColorField(key, label, initialColor, onChange, readOpacity) {
  const field = document.createElement('div');
  field.className = 'field';
  const caption = document.createElement('span');
  caption.textContent = label;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'color-trigger';
  trigger.dataset.setting = key;
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', popup.id);
  const swatch = document.createElement('span');
  swatch.className = 'color-swatch';
  swatch.setAttribute('aria-hidden', 'true');
  const value = document.createElement('span');
  trigger.append(swatch, value);

  /** @param {string} color */
  function display(color) {
    swatch.style.setProperty('--swatch', color);
    value.textContent = color;
    trigger.setAttribute('aria-label', label + ' ' + color);
  }

  display(initialColor);
  trigger.addEventListener('click', () => {
    if (popup.matches(':popover-open') && activeField?.trigger === trigger) {
      popup.hidePopover();
      return;
    }
    title.textContent = label;
    /**
     * @param {string} color
     * @param {number} opacity
     */
    const commit = (color, opacity) => {
      display(color);
      onChange(color, opacity);
    };
    if (popup.matches(':popover-open')) popup.hidePopover();
    activeField = { trigger, swatch, commit };
    for (const input of alphaControls) input.disabled = !readOpacity;
    alpha.title = readOpacity ? 'Effect opacity' : 'This color setting uses full opacity.';
    /** @type {HTMLElement} */ (widget.querySelector('.ui-colorpicker-hsv-h .ui-colorpicker-mode')).click();
    const opacity = Math.round((readOpacity?.() ?? 100) * 255 / 100).toString(16).padStart(2, '0');
    popup.showPopover({ source: trigger });
    picker.setColor(value.textContent + opacity);
    positionPopup();
  });
  field.append(caption, trigger);
  return field;
}
