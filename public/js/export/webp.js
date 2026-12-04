import createEncoder from '../../vendor/webp/webp_enc.js';
import { defaultOptions } from '../../vendor/webp/meta.js';

/**
 * @type {ReturnType<typeof createEncoder> | undefined}
 */
let encoder;

/**
 * @param {ImageData} image
 * @param {import('../recipes/recipes.js').ExportSettings} settings
 */
export async function encodeWebP(image, settings) {
  if (image.width > 16383 || image.height > 16383) {
    throw new Error('WebP output exceeds the format limit of 16,383 pixels per side.');
  }
  const options = { ...defaultOptions, quality: settings.quality };
  if (settings.webpMode === 'lossless' || settings.webpMode === 'nearLossless') {
    options.lossless = 1;
    options.quality = defaultOptions.quality;
    options.near_lossless = settings.webpMode === 'nearLossless' ? settings.webpNearLossless : 100;
  }
  if (settings.webpMode && settings.webpMode !== 'browser') {
    options.method = settings.webpEffort;
  }
  if (settings.webpMode === 'lossy') {
    options.alpha_quality = settings.webpAlphaQuality;
    options.alpha_compression = Number(settings.webpAlphaCompression === 'lossless');
    options.alpha_filtering = ['none', 'fast', 'best'].indexOf(settings.webpAlphaFilter);
    options.autofilter = Number(settings.webpAutoFilter);
    if (!settings.webpAutoFilter) {
      options.filter_strength = settings.webpFilterStrength;
      options.filter_sharpness = settings.webpFilterSharpness;
    }
    if (settings.webpGoal !== 'quality') {
      options.quality = defaultOptions.quality;
      options.pass = settings.webpPasses;
      if (settings.webpGoal === 'size') options.target_size = settings.targetSize * 1024;
      if (settings.webpGoal === 'psnr') options.target_PSNR = settings.webpPsnr;
    }
  }

  encoder ??= createEncoder({ noInitialRun: true });
  const module = await encoder;
  const result = module.encode(image.data, image.width, image.height, options);
  if (!result) throw new Error('WebP encoding failed.');
  return new Blob([result], { type: 'image/webp' });
}
