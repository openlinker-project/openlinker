/**
 * Sales space Colour
 *
 * The ready-made colours of a sales space, and the arithmetic of a colour somebody
 * picks: it is moved darker or lighter only when the dot would fade into the
 * page.
 *
 * @module features/connections/lib
 */
type Triple = [number, number, number];
type Theme = 'light' | 'dark';

/** In the order they are shown. No plain red: that means an error in the application. */
export const SALES_SPACE_PRESETS = {
  raspberry: '#c2416b',
  brick: '#b8573b',
  honey: '#c98a1b',
  olive: '#7f8a2c',
  green: '#3f8f5b',
  sea: '#1f8a8c',
  sky: '#2f93c8',
  blue: '#3a6fd0',
  violet: '#7a5cc7',
  heather: '#b45fb0',
  brown: '#87644a',
  graphite: '#5f6b7c',
} as const;

const channels = (hex: string): Triple =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Triple;
const toHex = (c: Triple): string =>
  `#${c
    .map((x) =>
      Math.round(Math.min(1, Math.max(0, x)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
const toLinear = (x: number): number => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const toGamma = (x: number): number =>
  x <= 0.0031308 ? 12.92 * x : 1.055 * Math.max(x, 0) ** (1 / 2.4) - 0.055;

/** OKLab: equal steps in it look equal to the eye. */
function toLab(hex: string): Triple {
  const [r, g, b] = channels(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function fromLab([lightness, a, b]: Triple): string {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return toHex(linear.map(toGamma) as Triple);
}

const luminance = (hex: string): number => {
  const [r, g, b] = channels(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const ALIKE = 0.055;
/** Two colours people mix up in a list. */
export const looksAlike = (a: string, b: string): boolean => {
  const [x, y] = [toLab(a), toLab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < ALIKE;
};

export const SURFACE: Record<Theme, string> = { light: '#ffffff', dark: '#16181d' };
const VISIBLE = 2.5;
export function dotColor(hex: string, theme: Theme): string {
  const step = theme === 'light' ? -0.01 : 0.01;
  const [start, a, b] = toLab(hex);
  let [dot, lightness] = [hex, start];
  while (contrast(dot, SURFACE[theme]) < VISIBLE && lightness >= 0 && lightness <= 1) {
    lightness += step;
    dot = fromLab([lightness, a, b]);
  }
  return dot;
}

/** Both themes at once: CSS takes one, so a change of theme needs no render. */
export const salesSpaceColorVars = (hex: string): Record<string, string> => ({
  '--sales-space-hue-light': dotColor(hex, 'light'),
  '--sales-space-hue-dark': dotColor(hex, 'dark'),
});

/** The tick on a colour: white or black, whichever is seen better. */
export const inkOn = (hex: string): string =>
  contrast(hex, '#ffffff') >= 3 ? '#ffffff' : '#15171c';

/** Hue 0-360, saturation and value 0-1. */
export function toHsv(hex: string): Triple {
  const [r, g, b] = channels(hex);
  const value = Math.max(r, g, b);
  const range = value - Math.min(r, g, b);
  const hue =
    range === 0
      ? 0
      : value === r
        ? ((g - b) / range + 6) % 6
        : value === g
          ? (b - r) / range + 2
          : (r - g) / range + 4;
  return [hue * 60, value ? range / value : 0, value];
}
export function fromHsv([hue, saturation, value]: Triple): string {
  const part = (n: number): number => {
    const k = (n + hue / 60) % 6;
    return value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return toHex([part(5), part(3), part(1)]);
}

/** "#3A6FD0", "3a6fd0" and "#36d" all mean a colour; anything else is `null`. */
export function readHex(text: string): string | null {
  const code = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(code)) return `#${code}`;
  return /^[0-9a-f]{3}$/.test(code) ? `#${[...code].map((c) => c + c).join('')}` : null;
}
