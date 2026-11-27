import { blackAndWhite, paletteNames } from './palettes.js';

const number = (label, value, min, max) => ({ label, value, min, max });
const flag = (label) => ({ label, value: false });
const color = (label, value) => ({ label, value });
const trimThreshold = (value) => number('Crop alpha cutoff (%)', value, 0, 100);
const choice = (label, value, options) => ({ label, value, options });
const opacity = (value) => number('Opacity (%)', value, 0, 100);
const radius = (value) => number('Radius (px)', value, 0, 100);
const angle = (value) => number('Angle (°)', value, 0, 360);
const shadowFields = {
  color: color('Color', '#000000'),
  opacity: opacity(65),
  offsetX: number('X offset (px)', 5, -1024, 1024),
  offsetY: number('Y offset (px)', 5, -1024, 1024),
  blur: number('Blur (px)', 4, 0, 100),
};

export const operations = {
  resize: {
    name: 'Resize', icon: '↔', description: 'Fit within a size limit',
    fields: {
      width: number('Maximum width', 1024, 1, 16384),
      height: number('Maximum height', 1024, 1, 16384),
      upscale: flag('Allow upscaling'),
    },
  },
  intensity: {
    name: 'Intensity to Transparency', icon: '◐', description: 'Turn brightness into opacity', fields: {},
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
      top: number('Top (px)', 16, 0, 8192),
      right: number('Right (px)', 16, 0, 8192),
      bottom: number('Bottom (px)', 16, 0, 8192),
      left: number('Left (px)', 16, 0, 8192),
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
    fields: { ...shadowFields, expand: flag('Expand canvas') },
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
      dithering: choice('Dithering', 'none', ['none', 'ordered', 'floydSteinberg']),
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
  quality: number('Quality (%)', 90, 1, 100),
  background: color('JPEG background', '#ffffff'),
};

const cleanupSteps = [{ type: 'clearAlpha' }, { type: 'trim' }];
const extractionSteps = [{ type: 'extract' }, { type: 'trim', settings: { threshold: 5 } }];

export const presets = [
  { name: 'Sticker cutout', description: 'Clear · Trim · Contour · WebP', icon: '✦', tone: 'mint',
    steps: [...cleanupSteps, { type: 'contour' }], format: 'webp' },
  { name: 'Extract & pad', description: 'Extract · Trim · Clear · Trim · Pad · PNG', icon: '⌑', tone: 'violet',
    steps: [...extractionSteps, ...cleanupSteps, { type: 'pad' }], format: 'png' },
  { name: 'Resize JPEG', description: 'Fit to 1024 × 1024', steps: [{ type: 'resize' }], format: 'jpeg', quality: 60 },
  { name: 'Intensity to alpha', description: 'Brightness to opacity', steps: [{ type: 'intensity' }], format: 'webp', quality: 92 },
  { name: 'Trim transparency', description: 'Clear · Trim · WebP', steps: cleanupSteps, format: 'webp', quality: 50 },
  { name: 'Contour border', description: 'Black outline · WebP', steps: [{ type: 'contour' }], format: 'webp', quality: 92 },
  { name: 'Extract parts', description: 'Select regions · Trim · WebP', steps: extractionSteps, format: 'webp' },
];

function defaults(fields) {
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.value]));
}

export function makeStep(type, settings, enabled = true) {
  return { id: nextId(), type, enabled, settings: { ...defaults(operations[type].fields), ...settings } };
}

let sequence = 0;

export function nextId() {
  return String(++sequence);
}

export function makeRecipe(preset) {
  const settings = defaults(exportFields);
  if (preset) {
    settings.format = preset.format;
    settings.quality = preset.quality ?? settings.quality;
  }
  const steps = (preset?.steps ?? []).map(({ type, settings }) => makeStep(type, settings));
  return { name: preset?.name ?? 'Untitled recipe', steps, export: settings };
}

export function serializeRecipe(recipe) {
  return JSON.stringify({
    version: 2,
    name: recipe.name,
    steps: recipe.steps.map(({ type, enabled, settings }) => ({ type, enabled, settings })),
    export: recipe.export,
  }, null, 2);
}

function validateFields(values, fields, label) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error(label + ' must contain settings.');
  }
  for (const name of Object.keys(values)) {
    if (!Object.hasOwn(fields, name)) throw new Error(label + ' has an unsupported setting: ' + name);
  }
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const value = field.optional && !Object.hasOwn(values, name) ? field.value : values[name];
    const valid = field.options ? field.options.includes(value)
      : typeof field.value === 'number' ? Number.isInteger(value) && value >= field.min && value <= field.max
      : typeof field.value === 'boolean' ? typeof value === 'boolean'
      : typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    if (!valid) throw new Error(label + ' has an invalid setting: ' + field.label);
    return [name, value];
  }));
}

export function parseRecipe(source) {
  const data = JSON.parse(source);
  if (data?.version !== 1 && data?.version !== 2) throw new Error('Unsupported recipe version.');
  if (typeof data.name !== 'string' || data.name.length > 120 || !Array.isArray(data.steps)) {
    throw new Error('The recipe needs a name and a list of steps.');
  }

  let extractionCount = 0;
  const steps = data.steps.flatMap((step, index) => {
    const label = 'Step ' + (index + 1);
    const fields = stepFields(step?.type, data.version);
    if (!fields) throw new Error(label + ' is an unsupported operation.');
    if (typeof step.enabled !== 'boolean') throw new Error(label + ' needs an enabled setting.');
    if (step.type === 'extract' && ++extractionCount > 1) throw new Error('Only one Extract Parts step is allowed.');
    let settings;
    if (step.type === 'trim') {
      settings = validateTrimSettings(step.settings, fields, label);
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
  return { name: data.name, steps, export: validateFields(data.export, exportFields, 'Export') };
}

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
