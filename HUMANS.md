# Humans

AI may not use this file.

## To do

- Add a "contains" option to the preview
- Add an option to automatically download any uploaded image after processing (default to enabled)
- Rename "Operations" to "Steps"
- Organize the steps into useful menu's
- Suggest more steps that we could add. Look at Affinity and Photoshop effects and effect layers
- Add a color option to the contour
- Compile it into a single file.
- Move all storage to browser based, preferably a format that survives browser refreshes and different devices.

## Layer effects

### First additions

- **Drop Shadow** — Cast a shadow from the visible silhouette. Controls: color, opacity, X/Y offset, and blur. Add an **Expand canvas** option to preserve the full shadow on tightly trimmed cutouts.
- **Color Overlay** — Recolor icons, stickers, and silhouettes while preserving transparency and antialiased edges. Controls: color and opacity.
- **Outer Glow** — Add a soft halo around visible pixels for neon sprites, highlights, or soft sticker borders. Controls: color, opacity, and radius.

### Follow-up additions

- **Inner Shadow** — Shade the inside edge of a silhouette for recessed icons or inset lettering.
- **Inner Glow** — Highlight the inside edge of a silhouette for rim lighting.
- **Gradient Overlay** — Apply a gradient across each image or extracted part, clipped to its silhouette. Controls: two colors, angle, and opacity.
- **Add Contour upgrade** — Add inside, centered, and outside placement to the existing outline operation.
- **Bevel & Emboss** — Add edge highlights and shadows for raised or stamped badges. Consider this after Inner Shadow and Inner Glow, since it needs more lighting controls.

## Adjustments and filters

- **Hue / Saturation** — Generate consistent color variants across a batch of assets.
- **Levels** — Set the black point, white point, and midtone gamma. Use before **Intensity to Transparency** to control which tones become faint or opaque.
- **Gradient Map** — Map pixel brightness to a chosen palette for duotones and sprite variants. Gradient Overlay uses pixel position, while Gradient Map uses brightness.
- **Threshold** — Convert artwork to hard black and white for stencils or high-contrast graphics.
- **Posterize** — Reduce the number of tonal levels for a flatter, stylized look.
- **Gaussian Blur** — Soften the image for a soft-focus effect.
- **Feather Alpha** — Soften transparency edges for smoother cutouts.
- **Unsharp Mask** — Restore edge definition after resizing, especially for thumbnails.
- **Palettize** - Conform the colors to a limited set of colors. Provide defaults for common old computer palettes like C64, EGA, VGA, ZX Spectrum, Gameboy, Nintendo NES and anything else you can think of that is a limited palette.
- **Pixelize** - Pixelize to a pixels with configurable ratio and scale.

## Recipe behavior

- Make each effect a reorderable recipe step with editable settings and its own preview.
- Example sticker recipe: `Extract Parts → Clear faint pixels → Trim → Color Overlay → Add Contour → Drop Shadow`.
- Apply Drop Shadow after Trim to establish the cutout bounds first and give the shadow room to expand.

## References

- [Affinity Photo 2 Help — layer effects, adjustments, and live filters](https://affinity.help/photo2/en-US.lproj/index.html)
- [Photoshop layer styles](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/apply-layer-effects/layer-style-effects-and-options-overview.html)
- [Photoshop adjustment layers](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/color-adjustment-fill-layers/work-with-adjustment-and-fill-layers.html)
- [Photoshop Smart Filters](https://helpx.adobe.com/photoshop/desktop/effects-filters/smart-filters/apply-and-manage-smart-filters.html)