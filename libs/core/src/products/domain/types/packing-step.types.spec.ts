import {
  InvalidPackingStepsError,
  PACKING_STEP_TEXT_MAX,
  normalizePackingSteps,
  resolvePackingSteps,
} from './packing-step.types';

describe('packing steps (#4370)', () => {
  it('should trim and keep valid steps in order', () => {
    expect(normalizePackingSteps([{ text: '  Wrap it ' }, { text: 'Tape it' }])).toEqual([
      { text: 'Wrap it' },
      { text: 'Tape it' },
    ]);
  });

  it('should refuse ten steps', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ text: `s${String(i)}` }));

    expect(() => normalizePackingSteps(ten)).toThrow(InvalidPackingStepsError);
  });

  it('should refuse an empty or whitespace-only step', () => {
    expect(() => normalizePackingSteps([{ text: '   ' }])).toThrow(InvalidPackingStepsError);
    expect(() => normalizePackingSteps([{}])).toThrow(InvalidPackingStepsError);
  });

  it('should refuse a step over the length limit', () => {
    expect(() => normalizePackingSteps([{ text: 'x'.repeat(PACKING_STEP_TEXT_MAX + 1) }])).toThrow(
      InvalidPackingStepsError
    );
  });

  it('should refuse anything that is not a list', () => {
    expect(() => normalizePackingSteps('nope')).toThrow(InvalidPackingStepsError);
  });

  it('should let a non-empty variant list override the product list', () => {
    const product = [{ text: 'P' }];
    const variant = [{ text: 'V' }];

    expect(resolvePackingSteps(variant, product)).toBe(variant);
    expect(resolvePackingSteps([], product)).toBe(product);
  });
});
