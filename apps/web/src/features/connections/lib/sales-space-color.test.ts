import { describe, expect, it } from 'vitest';
import {
  contrast,
  dotColor,
  SALES_SPACE_PRESETS,
  fromHsv,
  looksAlike,
  readHex,
  SURFACE,
  toHsv,
} from './sales-space-color';

const hex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;

describe('sales space colours', () => {
  it('should keep the dot visible whatever colour is picked, in both themes', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const picked = hex(r, g, b);
          for (const theme of ['light', 'dark'] as const) {
            expect(contrast(dotColor(picked, theme), SURFACE[theme])).toBeGreaterThan(2.4);
          }
          expect(fromHsv(toHsv(picked))).toBe(picked);
        }
  });

  it('should tell the ready-made colours apart', () => {
    const colors = Object.values(SALES_SPACE_PRESETS);
    colors.forEach((a, i) =>
      colors.slice(i + 1).forEach((b) => expect(looksAlike(a, b)).toBe(false))
    );
    expect(looksAlike('#3f8f5b', '#469a5f')).toBe(true);
  });

  it('should read a colour however it is written, and nothing else', () => {
    expect(readHex(' 3A6FD0 ')).toBe('#3a6fd0');
    expect(readHex('#36d')).toBe('#3366dd');
    expect(readHex('green')).toBeNull();
  });
});
