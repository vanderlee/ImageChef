const hexColors = source => source.trim().split(/\s+/).map(hex => [
  Number.parseInt(hex.slice(0, 2), 16),
  Number.parseInt(hex.slice(2, 4), 16),
  Number.parseInt(hex.slice(4, 6), 16),
]);
const cga = hexColors('000000 0000aa 00aa00 00aaaa aa0000 aa00aa aa5500 aaaaaa 555555 5555ff 55ff55 55ffff ff5555 ff55ff ffff55 ffffff');
const rgbCube = levels => levels.flatMap(red => levels.flatMap(green => levels.map(blue => [red, green, blue])));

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

const palettes = {
  C64: hexColors('000000 ffffff 68372b 70a4b2 6f3d86 588d43 352879 b8c76f 6f4f25 433900 9a6759 444444 6c6c6c 9ad284 6c5eb5 959595'),
  CGA: cga,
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

function colorTree(colors, axis = 0) {
  if (!colors.length) return null;

  colors.sort((first, second) => first[axis] - second[axis]);
  const middle = Math.floor(colors.length / 2);
  const nextAxis = (axis + 1) % 3;
  return {
    color: colors[middle],
    axis,
    lower: colorTree(colors.slice(0, middle), nextAxis),
    higher: colorTree(colors.slice(middle + 1), nextAxis),
  };
}

// Split the RGB search by channel so large palettes can skip distant colors.
export function nearestPaletteColor(name) {
  const tree = colorTree([...palettes[name]]);
  const target = [0, 0, 0];
  let bestColor;
  let bestDistance;

  function search(node) {
    if (!node) return;

    const { color, axis, lower, higher } = node;
    const distance = (color[0] - target[0]) ** 2 + (color[1] - target[1]) ** 2 + (color[2] - target[2]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestColor = color;
    }

    const delta = target[axis] - color[axis];
    search(delta < 0 ? lower : higher);
    if (delta * delta < bestDistance) search(delta < 0 ? higher : lower);
  }

  return (red, green, blue) => {
    target[0] = red;
    target[1] = green;
    target[2] = blue;
    bestDistance = Infinity;
    search(tree);
    return bestColor;
  };
}
