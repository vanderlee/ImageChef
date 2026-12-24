import { blackAndWhite, paletteNames } from '../images/palettes.js';

/**
 * @typedef {string | number | boolean} Setting
 * @typedef {Record<string, Setting>} Settings
 * @typedef {{label: string, value: Setting, options?: string[], min?: number, max?: number, sliderMax?: number, optional?: boolean, decimal?: boolean}} Field
 * @typedef {Record<string, Field>} Fields
 * @typedef {{name: string, description: string, icon: string, group?: string, fields: Fields}} OperationDefinition
 * @typedef {{file?: File, image?: import('../images/canvas.js').Surface, name: string, revision: string}} Watermark
 * @typedef {{id: string, type: string, enabled: boolean, settings: Settings, watermark?: Watermark}} RecipeStep
 * @typedef {{name: string, description: string, steps: RecipeStep[], export: ExportSettings}} Recipe
 * @typedef {{name: string, description: string, icon: string, tone?: string, steps: {type: string, settings?: Settings}[], format: string, quality?: number}} RecipePreset
 * @typedef {{[Key in keyof typeof exportFields]: (typeof exportFields)[Key]['value']}} ExportSettings
 */

/**
 * @param {string} label
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
const number = (label, value, min, max) => ({ label, value, min, max });
/** @param {string} label */
const flag = (label) => ({ label, value: false });
/**
 * @param {string} label
 * @param {string} value
 */
const color = (label, value) => ({ label, value });
/** @param {number} value */
const trimThreshold = (value) => number('Crop alpha cutoff (%)', value, 0, 100);
/**
 * @param {string} label
 * @param {string} value
 * @param {string[]} options
 */
const choice = (label, value, options) => ({ label, value, options });
/** @param {number} value */
const opacity = (value) => number('Opacity (%)', value, 0, 100);
/** @param {number} value */
const radius = (value) => number('Radius (px)', value, 0, 100);
/** @param {number} value */
const angle = (value) => number('Angle (°)', value, 0, 360);
const shadowFields = {
  color: color('Color', '#000000'),
  opacity: opacity(65),
  offsetX: number('X offset (px)', 5, -1024, 1024),
  offsetY: number('Y offset (px)', 5, -1024, 1024),
  blur: number('Blur (px)', 4, 0, 100),
};

/** @type {Record<string, OperationDefinition>} */
export const operations = {
  resize: {
    name: 'Resize', icon: '↔', description: 'Stretch, fit, or contain within a target size',
    fields: {
      mode: choice('Resize mode', 'fit', ['stretch', 'fit', 'contain']),
      units: choice('Size unit', 'pixels', ['pixels', 'percentage']),
      percentage: { ...number('Width (%)', 100, 1, 1638400), sliderMax: 400 },
      heightPercentage: { ...number('Height (%)', 100, 1, 1638400), sliderMax: 400 },
      limitOutputSize: flag('Limit output size'),
      width: number('Width (px)', 1024, 1, 16384),
      height: number('Height (px)', 1024, 1, 16384),
      lockBounds: { ...flag('Lock output bounds'), optional: true },
      lockPercentage: { label: 'Lock percentages', value: true },
      pixelArt: { ...flag('Pixel art'), optional: true },
    },
  },
  intensity: {
    name: 'Intensity to Transparency', icon: '◐', description: 'Turn brightness into opacity', fields: {},
  },
  paperToTransparency: {
    name: 'Paper to Transparency', icon: '◩', description: 'Remove flat paper color or clean up an alpha matte',
    fields: {
      mode: choice('Method', 'paper', ['paper', 'matte']),
      matte: color('Paper or matte color', '#ffffff'),
      tolerance: number('Tolerance (%)', 2, 0, 100),
      softness: number('Softness (%)', 98, 0, 100),
      edgesOnly: { label: 'Edges only', value: true },
      decontaminate: { label: 'Remove paper color from edges', value: true },
    },
  },
  morphAlpha: {
    name: 'Grow / Shrink Alpha', icon: '◈', description: 'Expand or contract the visible silhouette',
    fields: {
      mode: choice('Mode', 'grow', ['grow', 'shrink']),
      radius: number('Radius (px)', 1, 0, 32),
      shape: choice('Shape', 'round', ['round', 'square']),
    },
  },
  clearAlpha: {
    name: 'Clear faint pixels', icon: '✦', description: 'Clear pixels below an alpha cutoff',
    fields: { threshold: number('Alpha cutoff (%)', 3, 0, 100) },
  },
  trim: {
    name: 'Trim', icon: '⊡', description: 'Crop away matching edges',
    fields: {
      mode: choice('Background', 'transparency', ['transparency', 'color', 'auto']),
      color: color('Color', '#ffffff'),
    },
  },
  clip: {
    name: 'Clip', icon: '⌑', description: 'Remove a set amount from each edge',
    fields: {
      units: choice('Clip unit', 'pixels', ['pixels', 'percentage']),
      top: { ...number('Top', 0, 0, Number.MAX_SAFE_INTEGER), decimal: true },
      right: { ...number('Right', 0, 0, Number.MAX_SAFE_INTEGER), decimal: true },
      bottom: { ...number('Bottom', 0, 0, Number.MAX_SAFE_INTEGER), decimal: true },
      left: { ...number('Left', 0, 0, Number.MAX_SAFE_INTEGER), decimal: true },
    },
  },
  contour: {
    name: 'Add Contour', icon: '◎', description: 'Outline visible pixels',
    fields: {
      thickness: number('Thickness (%)', 10, 0, 30),
      color: { ...color('Color', '#000000'), optional: true },
      placement: { ...choice('Placement', 'outside', ['inside', 'centered', 'outside']), optional: true },
    },
  },
  extract: {
    name: 'Extract Parts', icon: '⌑', description: 'Keep each drawn region at its bounds',
    fields: {},
  },
  rotate: {
    name: 'Rotate', icon: '↻', description: 'Turn the image in quarter turns',
    fields: {
      rotation: choice('Clockwise rotation', '0', ['0', '90', '180', '270']),
    },
  },
  flip: {
    name: 'Flip', icon: '⇆', description: 'Mirror across either axis',
    fields: {
      horizontal: flag('Flip horizontally'),
      vertical: flag('Flip vertically'),
    },
  },
  pad: {
    name: 'Pad Canvas', icon: '⊞', description: 'Add transparent space',
    fields: {
      mode: choice('Mode', 'margins', ['margins', 'fixed']),
      units: { ...choice('Margin unit', 'pixels', ['pixels', 'percentage']), optional: true },
      top: number('Top', 16, 0, 8192),
      right: number('Right', 16, 0, 8192),
      bottom: number('Bottom', 16, 0, 8192),
      left: number('Left', 16, 0, 8192),
      width: number('Canvas width', 1024, 1, 16384),
      height: number('Canvas height', 1024, 1, 16384),
    },
  },
  background: {
    name: 'Add Background', icon: '▨', description: 'Fill behind the image',
    fields: { color: color('Background', '#ffffff') },
  },
  dropShadow: {
    name: 'Drop Shadow', icon: '◩', description: 'Cast a shadow behind the silhouette', group: 'Layer effects',
    fields: { ...shadowFields, spread: { ...number('Spread (px)', 0, 0, 32), optional: true },
      expand: flag('Expand canvas') },
  },
  watermark: {
    name: 'Watermark', icon: '◈', description: 'Place a logo or image over the output', group: 'Layer effects',
    fields: {
      position: choice('Position', 'bottom right', [
        'top left', 'top center', 'top right', 'center left', 'center', 'center right',
        'bottom left', 'bottom center', 'bottom right',
      ]),
      size: number('Size (% of canvas)', 25, 1, 100),
      opacity: opacity(100),
    },
  },
  colorOverlay: {
    name: 'Color Overlay', icon: '◉', description: 'Recolor the silhouette', group: 'Layer effects',
    fields: { color: color('Color', '#ff4080'), opacity: opacity(100) },
  },
  outerGlow: {
    name: 'Outer Glow', icon: '✧', description: 'Add a halo around visible pixels', group: 'Layer effects',
    fields: { color: color('Color', '#44ccff'), opacity: opacity(80), radius: radius(6) },
  },
  innerShadow: {
    name: 'Inner Shadow', icon: '◪', description: 'Shade the inside edge', group: 'Layer effects',
    fields: shadowFields,
  },
  innerGlow: {
    name: 'Inner Glow', icon: '✦', description: 'Light the inside edge', group: 'Layer effects',
    fields: { color: color('Color', '#ffffff'), opacity: opacity(80), radius: radius(5) },
  },
  gradientOverlay: {
    name: 'Gradient Overlay', icon: '◒', description: 'Color by position within the image', group: 'Layer effects',
    fields: { startColor: color('Start color', '#ff4080'), endColor: color('End color', '#4444ff'),
      angle: angle(0), opacity: opacity(100) },
  },
  bevelEmboss: {
    name: 'Bevel & Emboss', icon: '◇', description: 'Light and shade edges for depth', group: 'Layer effects',
    fields: { style: choice('Style', 'Raised', ['Raised', 'Recessed']), size: number('Edge size (px)', 4, 1, 100),
      angle: angle(225), opacity: opacity(80), highlight: color('Highlight', '#ffffff'),
      shadow: color('Shadow', '#000000') },
  },
  hueSaturation: {
    name: 'Hue / Saturation', icon: '◕', description: 'Shift hues and adjust color intensity', group: 'Adjustments and filters',
    fields: { hue: number('Hue shift (°)', 0, -180, 180), saturation: number('Saturation change (%)', 0, -100, 100) },
  },
  contrast: {
    name: 'Brightness / Contrast', icon: '◑', description: 'Lighten or darken and adjust tonal contrast', group: 'Adjustments and filters',
    fields: { brightness: number('Brightness change (%)', 0, -100, 100), amount: number('Contrast change (%)', 0, -100, 100) },
  },
  levels: {
    name: 'Levels', icon: '▥', description: 'Adjust shadows, highlights, and midtones', group: 'Adjustments and filters',
    fields: { black: number('Black point', 0, 0, 254), white: number('White point', 255, 1, 255),
      gamma: number('Gamma (%)', 100, 10, 500) },
  },
  gradientMap: {
    name: 'Gradient Map', icon: '◓', description: 'Color by pixel brightness', group: 'Adjustments and filters',
    fields: { dark: color('Shadow color', '#181040'), light: color('Highlight color', '#ffcc88') },
  },
  threshold: {
    name: 'Threshold', icon: '◐', description: 'Convert to high-contrast black and white', group: 'Adjustments and filters',
    fields: { cutoff: number('Brightness cutoff', 128, 0, 255) },
  },
  posterize: {
    name: 'Posterize', icon: '▤', description: 'Reduce colors by channel or palette', group: 'Adjustments and filters',
    fields: {
      palette: choice('Palette', 'levels', ['levels', blackAndWhite, ...paletteNames]),
      levels: number('Levels per channel', 4, 2, 256),
      dithering: choice('Dithering', 'none', ['none', 'ordered', 'floydSteinberg', 'stucki', 'atkinson', 'sierra']),
      ditheringAmount: { ...number('Dithering amount (%)', 100, 0, 100), optional: true },
    },
  },
  gaussianBlur: {
    name: 'Gaussian Blur', icon: '◌', description: 'Soften color and transparency', group: 'Adjustments and filters',
    fields: { radius: radius(3) },
  },
  featherAlpha: {
    name: 'Feather Alpha', icon: '◔', description: 'Soften transparency edges', group: 'Adjustments and filters',
    fields: { radius: radius(3) },
  },
  unsharpMask: {
    name: 'Unsharp Mask', icon: '✧', description: 'Sharpen local details', group: 'Adjustments and filters',
    fields: { radius: radius(2), amount: number('Amount (%)', 100, 0, 300),
      threshold: number('Detail threshold', 0, 0, 255) },
  },
  pixelize: {
    name: 'Pixelize', icon: '▦', description: 'Turn the image into blocks', group: 'Adjustments and filters',
    fields: { scale: number('Block height (px)', 8, 1, 256), ratio: number('Block width / height (%)', 100, 10, 400) },
  },
};

export const exportFields = {
  format: choice('Format', 'png', ['png', 'webp', 'jpeg']),
  webpMode: { ...choice('WebP compression', 'browser', ['browser', 'lossy', 'lossless', 'nearLossless']), optional: true },
  webpGoal: { ...choice('WebP target', 'quality', ['quality', 'size', 'psnr']), optional: true },
  jpegGoal: { ...choice('JPEG target', 'quality', ['quality', 'size']), optional: true },
  quality: number('Quality (%)', 90, 1, 100),
  targetSize: { ...number('Target size (KiB)', 256, 1, 1048576), optional: true },
  webpPsnr: { ...number('Target PSNR (dB)', 40, 1, 99), optional: true },
  webpNearLossless: { ...number('Near-lossless fidelity (%)', 60, 0, 99), optional: true },
  webpEffort: { ...number('Encoding effort', 4, 0, 6), optional: true },
  webpAlphaQuality: { ...number('Alpha quality (%)', 100, 0, 100), optional: true },
  webpAlphaCompression: { ...choice('Alpha compression', 'lossless', ['lossless', 'none']), optional: true },
  webpAlphaFilter: { ...choice('Alpha filtering', 'fast', ['none', 'fast', 'best']), optional: true },
  webpFilterStrength: { ...number('Deblocking strength', 60, 0, 100), optional: true },
  webpFilterSharpness: { ...number('Deblocking sharpness', 0, 0, 7), optional: true },
  webpAutoFilter: { ...flag('Automatically tune deblocking'), optional: true },
  webpPasses: { ...number('Target search passes', 6, 1, 10), optional: true },
  pngFlatten: { ...flag('Fill PNG transparency'), optional: true },
  pngBackground: { ...color('PNG background', '#ffffff'), optional: true },
  background: color('JPEG background', '#ffffff'),
  downloadMode: { ...choice('Download as', 'individual', ['individual', 'zip']), optional: true },
};

/**
 * @param {string} key
 * @param {ExportSettings} settings
 */
export function exportFieldVisible(key, settings) {
  const { format, webpMode, webpGoal, jpegGoal } = settings;
  const webpLossy = format === 'webp' && webpMode === 'lossy';
  const webpTarget = webpLossy && webpGoal !== 'quality';
  switch (key) {
    case 'quality': return (format === 'webp' && (webpMode === 'browser' || (webpLossy && !webpTarget)))
      || (format === 'jpeg' && jpegGoal === 'quality');
    case 'targetSize': return (format === 'jpeg' && jpegGoal === 'size') || (webpLossy && webpGoal === 'size');
    case 'webpMode': return format === 'webp';
    case 'webpGoal': return webpLossy;
    case 'webpPsnr': return webpLossy && webpGoal === 'psnr';
    case 'webpPasses': return webpTarget;
    case 'webpNearLossless': return format === 'webp' && webpMode === 'nearLossless';
    case 'webpEffort': return format === 'webp' && webpMode !== 'browser';
    case 'webpFilterStrength':
    case 'webpFilterSharpness': return webpLossy && !settings.webpAutoFilter;
    case 'webpAlphaFilter': return webpLossy && settings.webpAlphaCompression === 'lossless';
    case 'webpAlphaCompression':
    case 'webpAlphaQuality':
    case 'webpAutoFilter': return webpLossy;
    case 'jpegGoal':
    case 'background': return format === 'jpeg';
    case 'pngFlatten': return format === 'png';
    case 'pngBackground': return format === 'png' && settings.pngFlatten;
    case 'downloadMode': return false;
    default: return true;
  }
}

const cleanupSteps = [{ type: 'clearAlpha' }, { type: 'trim' }];
const extractionSteps = [{ type: 'extract' }, { type: 'trim', settings: { threshold: 5 } }];

export const defaultPreset = {
  name: 'Trim transparency', description: 'Remove faint pixels and crop away transparent edges. Save as WebP.',
  icon: operations.trim.icon, steps: cleanupSteps, format: 'webp', quality: 50,
};

/** @type {RecipePreset[]} */
export const presets = [
  { name: 'Sticker cutout', description: 'Clean up transparent edges and outline the image like a sticker. Save as WebP.', icon: '✦', tone: 'mint',
    steps: [...cleanupSteps, { type: 'contour' }], format: 'webp' },
  { name: 'Extract & pad', description: 'Clean up the edges of each selected region and add transparent padding. Save each part as PNG.', icon: operations.pad.icon,
    steps: [...extractionSteps, ...cleanupSteps, { type: 'pad' }], format: 'png' },
  { name: 'Resize JPEG', description: 'Fit the image within 1024 × 1024 pixels and save as JPEG.',
    icon: operations.resize.icon,
    steps: [{ type: 'resize', settings: { units: 'percentage', limitOutputSize: true } }], format: 'jpeg', quality: 60 },
  { name: 'Intensity to alpha', description: 'Turn brightness into opacity, making darker pixels more transparent. Save as WebP.',
    icon: operations.intensity.icon, steps: [{ type: 'intensity' }], format: 'webp', quality: 92 },
  defaultPreset,
  { name: 'White Paper', description: 'Remove light paper from scans and save as transparent PNG.',
    icon: operations.paperToTransparency.icon, steps: [{ type: 'paperToTransparency' }], format: 'png' },
  { name: 'White Matte', description: 'Remove white fringe from existing transparency and save as PNG.',
    icon: operations.paperToTransparency.icon,
    steps: [{ type: 'paperToTransparency', settings: { mode: 'matte' } }], format: 'png' },
  { name: 'Black Matte', description: 'Remove black fringe from existing transparency and save as PNG.',
    icon: operations.paperToTransparency.icon,
    steps: [{ type: 'paperToTransparency', settings: { mode: 'matte', matte: '#000000' } }], format: 'png' },
  { name: 'Contour border', description: 'Add a black outline around visible pixels and save as WebP.',
    icon: operations.contour.icon, steps: [{ type: 'contour' }], format: 'webp', quality: 92 },
  {
    name: 'Boardgame contours',
    description: 'Add a black outline around visible pixels and save as WebP.',
    icon: operations.contour.icon,
    steps: [
      { type: 'clearAlpha', settings: { threshold: 5 } },
      { type: 'featherAlpha', settings: { radius: 10 } },
      { type: 'contour', settings: { thickness: 1, color: '#000000', placement: 'outside' } },
      { type: 'featherAlpha', settings: { radius: 1 } },
      { type: 'contour', settings: { thickness: 2, color: '#ffffff', placement: 'outside' } },
      { type: 'featherAlpha', settings: { radius: 1 } },
      { type: 'trim', settings: { mode: 'transparency', color: '#ffffff' } },
    ],
    format: 'webp',
    quality: 92,
  },
  { name: 'Extract parts', description: 'Crop each selected region, trim transparent edges, and save each part as WebP.',
    icon: operations.extract.icon, steps: extractionSteps, format: 'webp' },
];

/**
 * @param {Fields} fields
 * @returns {Settings}
 */
function defaults(fields) {
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.value]));
}

/**
 * @param {string} type
 * @param {Settings} [settings]
 * @returns {RecipeStep}
 */
export function makeStep(type, settings, enabled = true) {
  return { id: nextId(), type, enabled, settings: { ...defaults(operations[type].fields), ...settings } };
}

let sequence = 0;

export function nextId() {
  return String(++sequence);
}

/**
 * @param {RecipePreset} [preset]
 * @returns {Recipe}
 */
export function makeRecipe(preset) {
  const settings = defaults(exportFields);
  if (preset) {
    settings.format = preset.format;
    settings.quality = preset.quality ?? settings.quality;
  }
  const steps = (preset?.steps ?? []).map(({ type, settings }) => makeStep(type, settings));
  return { name: preset?.name ?? 'Untitled recipe', description: preset?.description ?? '', steps,
    export: /** @type {ExportSettings} */ (settings) };
}

/** @param {Recipe} recipe */
export function serializeRecipe(recipe) {
  return JSON.stringify({
    version: 2,
    name: recipe.name,
    description: recipe.description,
    steps: recipe.steps.map(({ type, enabled, settings }) => ({ type, enabled, settings })),
    export: recipe.export,
  }, null, 2);
}

/**
 * @param {unknown} values
 * @param {Fields} fields
 * @param {string} label
 * @returns {Settings}
 */
function validateFields(values, fields, label) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error(label + ' must contain settings.');
  }
  const input = /** @type {Record<string, unknown>} */ (values);
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(fields, name)) throw new Error(label + ' has an unsupported setting: ' + name);
  }
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const value = field.optional && !Object.hasOwn(input, name) ? field.value : input[name];
    const valid = field.options ? typeof value === 'string' && field.options.includes(value)
      : typeof field.value === 'number' ? typeof value === 'number'
        && (field.decimal ? Number.isFinite(value) : Number.isInteger(value))
        && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity)
      : typeof field.value === 'boolean' ? typeof value === 'boolean'
      : typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    if (!valid) throw new Error(label + ' has an invalid setting: ' + field.label);
    return [name, /** @type {Setting} */ (value)];
  }));
}

/**
 * @param {string} source
 * @returns {Recipe}
 */
export function parseRecipe(source) {
  const data = JSON.parse(source);
  if (data?.version !== 1 && data?.version !== 2) throw new Error('Unsupported recipe version.');
  if (typeof data.name !== 'string' || data.name.length > 120 || !Array.isArray(data.steps)) {
    throw new Error('The recipe needs a name and a list of steps.');
  }
  const description = Object.hasOwn(data, 'description') ? data.description : '';
  if (typeof description !== 'string') throw new Error('The recipe description must be text.');

  let extractionCount = 0;
  const rawSteps = /** @type {{type?: string, enabled?: boolean, settings?: Record<string, unknown>}[]} */ (data.steps);
  const steps = rawSteps.flatMap((step, index) => {
    const label = 'Step ' + (index + 1);
    const fields = stepFields(step?.type, data.version);
    if (!fields || typeof step.type !== 'string') throw new Error(label + ' is an unsupported operation.');
    if (typeof step.enabled !== 'boolean') throw new Error(label + ' needs an enabled setting.');
    if (step.type === 'extract' && ++extractionCount > 1) throw new Error('Only one Extract Parts step is allowed.');
    let settings;
    if (step.type === 'trim') {
      settings = validateTrimSettings(step.settings, fields, label);
    } else if (step.type === 'resize' && step.settings && !Object.hasOwn(step.settings, 'units')) {
      settings = migrateResizeSettings(step.settings, fields, label);
    } else if (step.type === 'posterize' && step.settings && !Object.hasOwn(step.settings, 'palette')
      && !Object.hasOwn(step.settings, 'dithering')) {
      settings = validateFields(step.settings, { levels: fields.levels }, label);
    } else {
      settings = validateFields(step.settings, fields, label);
    }
    if (step.type === 'palettize') return [makeStep('posterize', settings, step.enabled)];
    return data.version === 1
      ? migrateStep(step.type, settings, step.enabled)
      : [makeStep(step.type, settings, step.enabled)];
  });
  // Accept retired options in recipes and browser drafts.
  const { webpExact, closeAfterExport, ...settings } = validateFields(data.export, {
    ...exportFields,
    webpExact: { ...flag('Preserve RGB under transparent pixels'), optional: true },
    closeAfterExport: { ...flag('Close image after output'), optional: true },
  }, 'Export');
  return { name: data.name, description, steps, export: /** @type {ExportSettings} */ (settings) };
}

/**
 * @param {object} values
 * @param {Fields} fields
 * @param {string} label
 * @returns {Settings}
 */
function migrateResizeSettings(values, fields, label) {
  const { width, height, lockBounds, pixelArt, percentage, limitOutputSize } = fields;
  const legacyFields = { width, height, lockBounds, pixelArt, percentage: { ...percentage, optional: true } };
  if (!Object.hasOwn(values, 'upscale')) {
    const settings = validateFields(values, { ...legacyFields, limitOutputSize }, label);
    return { ...settings, units: 'percentage', heightPercentage: settings.percentage };
  }

  const { mode, upscale, ...settings } = validateFields(values, {
    ...legacyFields, mode: { ...choice('Sizing mode', 'fit', ['fit', 'percentage']), optional: true },
    upscale: flag('Allow upscaling'),
  }, label);

  if (mode === 'percentage') {
    return { ...settings, units: 'percentage', heightPercentage: settings.percentage };
  }
  if (upscale) return { ...settings, percentage: 100 };
  return { ...settings, units: 'percentage', limitOutputSize: true, percentage: 100, heightPercentage: 100 };
}

/**
 * @param {unknown} settings
 * @param {Fields} fields
 * @param {string} label
 */
function validateTrimSettings(settings, fields, label) {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    if (!Object.keys(settings).length) return {};
    if (Object.hasOwn(settings, 'threshold')) {
      const legacyFields = { threshold: trimThreshold(0) };
      if (!Object.hasOwn(settings, 'mode')) return validateFields(settings, legacyFields, label);
      return validateFields(settings, { ...fields, ...legacyFields }, label);
    }
  }
  return validateFields(settings, fields, label);
}

/**
 * @param {unknown} type
 * @param {number} version
 * @returns {Fields | undefined}
 */
function stepFields(type, version) {
  if (typeof type !== 'string') return undefined;
  if (type === 'palettize') return { palette: choice('Palette', 'C64', paletteNames) };
  if (version === 1) {
    if (type === 'cleanup') return operations.clearAlpha.fields;
    if (type === 'extract') return { threshold: trimThreshold(5) };
    if (type === 'rotate') return { ...operations.rotate.fields, ...operations.flip.fields };
    if (type === 'clearAlpha' || type === 'trim' || type === 'flip') return undefined;
  }
  return Object.hasOwn(operations, type) ? operations[type].fields : undefined;
}

/**
 * @param {string} type
 * @param {Settings} settings
 * @param {boolean} enabled
 */
function migrateStep(type, settings, enabled) {
  if (type === 'cleanup') {
    return [makeStep('clearAlpha', settings, enabled), makeStep('trim', { threshold: 0 }, enabled)];
  }
  if (type === 'extract') {
    return [makeStep('extract', {}, enabled), makeStep('trim', settings, enabled)];
  }
  if (type === 'rotate') {
    const { rotation, horizontal, vertical } = settings;
    return [makeStep('rotate', { rotation }, enabled), makeStep('flip', { horizontal, vertical }, enabled)];
  }
  return [makeStep(type, settings, enabled)];
}
