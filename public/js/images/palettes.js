/**
 * @param {string} source
 * @returns {number[][]}
 */
const hexColors = source => source.trim().split(/\s+/).map(hex => [
  Number.parseInt(hex.slice(0, 2), 16),
  Number.parseInt(hex.slice(2, 4), 16),
  Number.parseInt(hex.slice(4, 6), 16),
]);
const cga = hexColors('000000 0000aa 00aa00 00aaaa aa0000 aa00aa aa5500 aaaaaa 555555 5555ff 55ff55 55ffff ff5555 ff55ff ffff55 ffffff');
/** @param {number[]} levels */
const rgbCube = levels => levels.flatMap(red => levels.flatMap(green => levels.map(blue => [red, green, blue])));

/** @param {number[]} ramp */
function vgaHueRing([low, quarter, half, threeQuarters, high]) {
  const rising = [low, quarter, half, threeQuarters];
  const falling = [high, threeQuarters, half, quarter];
  return [
    ...rising.map(value => [value, low, high]),
    ...falling.map(value => [high, low, value]),
    ...rising.map(value => [high, value, low]),
    ...falling.map(value => [value, high, low]),
    ...rising.map(value => [low, high, value]),
    ...falling.map(value => [low, value, high]),
  ];
}

// Mode 13h BIOS colors expressed as 6-bit DAC levels.
// https://dosbox-x.com/doxygen/html/int10__modes_8cpp_source.html#l00560
const vgaGray = [0, 5, 8, 11, 14, 17, 20, 24, 28, 32, 36, 40, 45, 50, 56, 63];
const vgaRamps = [
  [0, 16, 31, 47, 63], [31, 39, 47, 55, 63], [45, 49, 54, 58, 63],
  [0, 7, 14, 21, 28], [14, 17, 21, 24, 28], [20, 22, 24, 26, 28],
  [0, 4, 8, 12, 16], [8, 10, 12, 14, 16], [11, 12, 13, 15, 16],
];

/** @type {Record<string, number[][]>} */
const palettes = {
  C64: hexColors('000000 ffffff 68372b 70a4b2 6f3d86 588d43 352879 b8c76f 6f4f25 433900 9a6759 444444 6c6c6c 9ad284 6c5eb5 959595'),
  CGA: cga,
  // The 320×200 RGBI palettes use black as the default background color.
  'CGA 0 (Low)': [cga[0], cga[2], cga[4], cga[6]],
  'CGA 0 (High)': [cga[0], cga[10], cga[12], cga[14]],
  'CGA 1 (Low)': [cga[0], cga[3], cga[5], cga[7]],
  'CGA 1 (High)': [cga[0], cga[11], cga[13], cga[15]],
  'CGA Mode 5 (Low)': [cga[0], cga[3], cga[4], cga[7]],
  'CGA Mode 5 (High)': [cga[0], cga[11], cga[12], cga[15]],
  EGA: rgbCube([0, 85, 170, 255]),
  VGA: [...cga, ...[
    ...vgaGray.map(level => [level, level, level]), ...vgaRamps.flatMap(vgaHueRing),
  ].map(color => color.map(level => Math.round(level * 255 / 63)))],
  'ZX Spectrum': [...rgbCube([0, 205]), ...rgbCube([0, 255])],
  'Game Boy': hexColors('0f380f 306230 8bac0f 9bbc0f'),
  NES: hexColors(`
    545454 001e74 081090 300088 440064 5c0030 540400 3c1800 202a00 083a00 004000 003c00 00323c 000000
    989698 084cc4 3032ec 5c1ee4 8814b0 a01464 982220 783c00 545a00 287200 087c00 007628 006678
    eceeec 4c9aec 787cec b062ec e454ec ec58b4 ec6a64 d48820 a0aa00 74c400 4cd020 38cc6c 38b4cc 3c3c3c
    eceeec a8ccec bcbcec d4b2ec ecaeec ecaed4 ecb4b0 e4c490 ccd278 b4de78 a8e290 98e2b4 a0d6e4`),
  Grayscale: hexColors('000000 555555 aaaaaa ffffff'),
};

export const blackAndWhite = 'Black & White';
export const paletteNames = Object.keys(palettes);

/** @param {number} value */
function linearizeChannel(value) {
  const normalized = value / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

const linearChannels = Array.from({ length: 256 }, (_, value) => linearizeChannel(value));

// https://bottosson.github.io/posts/oklab/#converting-from-linear-srgb-to-oklab
/**
 * @param {number} red
 * @param {number} green
 * @param {number} blue
 */
function toOklab(red, green, blue) {
  const linearRed = linearChannels[red] ?? linearizeChannel(red);
  const linearGreen = linearChannels[green] ?? linearizeChannel(green);
  const linearBlue = linearChannels[blue] ?? linearizeChannel(blue);

  const long = Math.cbrt(0.4122214708 * linearRed + 0.5363325363 * linearGreen + 0.0514459929 * linearBlue);
  const medium = Math.cbrt(0.2119034982 * linearRed + 0.6806995451 * linearGreen + 0.1073969566 * linearBlue);
  const short = Math.cbrt(0.0883024619 * linearRed + 0.2817188376 * linearGreen + 0.6299787005 * linearBlue);

  return [
    0.2104542553 * long + 0.7936177850 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.4285922050 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.8086757660 * short,
  ];
}

/**
 * @typedef {{rgb: number[], lab: number[]}} PaletteColor
 * @typedef {{color: PaletteColor, axis: number, lower: ColorNode | null, higher: ColorNode | null}} ColorNode
 */
/** @param {PaletteColor[]} colors @returns {ColorNode | null} */
function colorTree(colors, axis = 0) {
  if (!colors.length) return null;

  colors.sort((first, second) => first.lab[axis] - second.lab[axis]);
  const middle = Math.floor(colors.length / 2);
  const nextAxis = (axis + 1) % 3;
  return {
    color: colors[middle],
    axis,
    lower: colorTree(colors.slice(0, middle), nextAxis),
    higher: colorTree(colors.slice(middle + 1), nextAxis),
  };
}

// Search in Oklab and return the original sRGB palette entry.
/** @param {string} name */
export function nearestPaletteColor(name) {
  const tree = colorTree(palettes[name].map(rgb => ({ rgb, lab: toOklab(rgb[0], rgb[1], rgb[2]) })));
  /** @type {number[]} */
  let target;
  /** @type {number[]} */
  let bestColor = palettes[name][0];
  /** @type {number} */
  let bestDistance;

  /**
   * @param {ColorNode | null} node
   */
  function search(node) {
    if (!node) return;

    const { color, axis, lower, higher } = node;
    const { rgb, lab } = color;
    const distance = (lab[0] - target[0]) ** 2 + (lab[1] - target[1]) ** 2 + (lab[2] - target[2]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestColor = rgb;
    }

    const delta = target[axis] - lab[axis];
    search(delta < 0 ? lower : higher);
    if (delta * delta < bestDistance) search(delta < 0 ? higher : lower);
  }

  return (/** @type {number} */ red, /** @type {number} */ green, /** @type {number} */ blue) => {
    target = toOklab(red, green, blue);
    bestDistance = Infinity;
    search(tree);
    return bestColor;
  };
}
