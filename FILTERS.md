# ImageChef filter roadmap

The first cleanup release adds **Paper to Transparency**, **Grow / Shrink Alpha**, and **Drop Shadow spread**. These filters turn flat scans and cutouts into transparent assets and apply the same finish across a batch. Fringe correction and glow spread are candidates for the next cleanup release.

The ranking favors frequent batch use, improvements over today's recipes, reusable implementation, and results a user can set once and reproduce on multiple inputs. It assumes ImageChef remains a browser-local recipe editor. The companion CSV maps all 287 entries in the original vendor catalog to one primary family. A family can contain several steps, modes, and presets. Its rank indicates where work should start within that family.

| Rank | Family | First useful release |
|---:|---|---|
| 1 | Paper to Transparency | White Paper extracts alpha from a flat paper color. White Matte and Black Matte clean up partially transparent RGB using existing alpha. |
| 2 | Edge Cleanup | Grow / Shrink Alpha supports a radius and round or square neighborhoods. It composes with `clearAlpha`, `featherAlpha`, and `trim`. Add color-fringe correction as a subsequent edge-only operation. |
| 3 | Outline, Shadow and Glow | Contour supports inside, centered, and outside placement. Drop Shadow uses the shared round alpha mask for spread. Add glow spread or choke through the same primitives. |
| 4 | Tone Controls | Brightness / Contrast is available. Extend `levels` with output black and white while preserving gamma behavior. Add Exposure, then Curves once the editor supports serialized control points. |
| 5 | Recolor and Overlay | Extend Hue/Saturation with lightness and optional hue ranges. Share a gradient definition with stops and interpolation between Gradient Map and Gradient Overlay. Keep both step types because one maps luminance and the other position. |
| 6 | Pixel Art and Print | Reuse `pixelize` and the existing palette and dithering controls in `posterize`. Add Halftone as a separate step with dot shape, cell size, and angle. Implement monochrome and CMYK screens in that order. |
| 7 | Blur | Preserve the Gaussian step. Share filter infrastructure across Box, Motion, and Radial modes, exposing only the fields for each mode. Add field, iris, and path editors when reusable spatial controls exist. |
| 8 | Sharpen and Local Contrast | Add sensible presets to the existing Unsharp Mask. Build High Pass on the same low-pass primitive and expose it separately for distinct output and compositing. Defer deconvolution. |
| 9 | Noise, Grain and Denoise | Ship seeded Add Noise with uniform/Gaussian distributions and monochrome/color modes. Add Median and impulse-noise cleanup separately. Photographic grain can build on seeded noise with tonal modulation. |
| 10 | Transform, Tile and Warp | Start with Offset/Wrap, Mirror, and Perspective. Share inverse coordinate mapping and edge sampling. File-driven Displace and interactive Mesh Warp need separate input and editing support. |
| 11 | Texture and Lighting | Start with Vignette, Bloom, and seeded textures. Reuse blur, gradient, and procedural noise code. Complex lighting needs its own implementation and controls. |
| 12 | Channel and Color Management | Start with Channel Mixer, optional LUT grading, and shared channel routing. Advanced convolution, expression editing, and proofing depend on deeper color and data support. |
| 13 | Artistic Looks | Use recipe presets where existing primitives give a useful result. Faux screen print, pencil, or paper texture can build on halftone, edge detection, and seeded grain. Verify the look before naming it after a vendor filter. |
| 14 | Photo and Model Workflows | Defer Camera Raw, Liquify, lens profiles, restoration, and portrait effects. They need domain-specific editors, data, or model dependencies. |
| 15 | Specialist Workflows | Defer astrophotography and legacy video. Their multi-image, multi-output, or field-based processing has limited overlap with current ImageChef recipes. |

## Where to share code

- **Paper removal and matte cleanup.** White-paper extraction estimates new alpha from an opaque source. White/black matte cleanup removes contamination from RGB where alpha already exists. They can share alpha-aware compositing and previews. Keep their math and alpha behavior explicit so that cleanup cannot silently erase opaque white artwork.
- **Outline, shadow, glow, and bevel.** Share mask construction and edge distance or morphology. Keep independent step IDs and expose controls appropriate to each effect. Distance fields can support outline placement and bevel falloff later. Measure canvas bounds in preview and export, including shadows cast outside the original canvas.
- **Levels, curves, gradient map, and threshold.** Share tone-transfer and channel routing when the operations support it. Preserve color-space and luminance conventions per operation. Keep spatial gradients independent of luminance mapping.
- **Smoothing, sharpening, and high pass.** Share low-pass kernels and border handling. Keep separately named steps when the output differs. Median and bilateral filters need their own sampling rules.
- **Palette reduction, dithering, and halftone.** Reuse the current palette reducer and quantization infrastructure. Halftone needs explicit control over screen geometry, so give it a dedicated step.

## Cleanup controls

1. **Paper to Transparency.** Set the paper color, tolerance, and softness for the scan. Edges Only limits extraction to candidate pixels connected to the perimeter through their horizontal or vertical neighbors. Existing Alpha Matte mode removes the chosen matte from partially transparent pixels and preserves their alpha.
2. **Grow / Shrink Alpha.** Apply a round or square neighborhood with a radius of 0–32 pixels at the current recipe step resolution. Grow copies the nearest color among pixels with the winning alpha. Shrink keeps the original RGB wherever the result stays visible. Canvas size stays fixed.
3. **Drop Shadow.** Spread grows the shadow mask by 0–32 pixels before blur and offset. Expand Canvas includes spread in the output bounds. Zero spread preserves rendering for older recipes.

Relevant entry points are [recipes.js](public/js/recipes/recipes.js) and [images.js](public/js/images/images.js). The priority map links to the original catalog by Catalog ID. Shared families indicate implementation overlap. Pixel equivalence with a vendor operation requires separate calibration.
