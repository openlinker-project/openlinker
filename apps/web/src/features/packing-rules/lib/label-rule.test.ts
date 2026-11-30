import { describe, expect, it } from 'vitest';

import {
  labelDraftFrom,
  labelSettingsFromDraft,
  parseBoxCm,
  sizeChoiceFor,
  wireTemplateForSize,
} from './label-rule';

describe('label rule size mapping', () => {
  it('should map A / B / C to small / medium / large and back', () => {
    expect(wireTemplateForSize('A')).toBe('small');
    expect(wireTemplateForSize('B')).toBe('medium');
    expect(wireTemplateForSize('C')).toBe('large');
    expect(sizeChoiceFor('medium')).toBe('B');
  });

  it('should read a typed carrier code as custom and nothing as unchosen', () => {
    expect(sizeChoiceFor('XL-9')).toBe('custom');
    expect(sizeChoiceFor(undefined)).toBe('');
  });
});

describe('parseBoxCm', () => {
  it('should parse three numbers however they are separated', () => {
    expect(parseBoxCm('30 × 20 × 10')).toEqual([30, 20, 10]);
    expect(parseBoxCm('30x20x10')).toEqual([30, 20, 10]);
    expect(parseBoxCm('30 20,5 10')).toEqual([30, 20.5, 10]);
  });

  it('should refuse anything that is not exactly three numbers', () => {
    expect(parseBoxCm('30 × 20')).toBeNull();
    expect(parseBoxCm('a × b × c')).toBeNull();
  });
});

describe('labelDraftFrom', () => {
  it('should show the box in cm and keep a custom code', () => {
    const draft = labelDraftFrom({
      enabled: true,
      parcelTemplate: 'XL-9',
      defaultWeightGrams: 800,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 100,
    });
    expect(draft).toEqual({ size: 'custom', customTemplate: 'XL-9', weight: '800', box: '30 × 20 × 10' });
  });
});

describe('labelSettingsFromDraft', () => {
  const base = { size: 'B', customTemplate: '', weight: '1000', box: '30 × 20 × 10' } as const;

  it('should convert A/B/C, grams and cm to the wire units', () => {
    expect(labelSettingsFromDraft(base)).toEqual({
      ok: true,
      settings: { parcelTemplate: 'medium', defaultWeightGrams: 1000, lengthMm: 300, widthMm: 200, heightMm: 100 },
    });
  });

  it('should require a weight', () => {
    expect(labelSettingsFromDraft({ ...base, weight: '' })).toEqual({ ok: false, problem: 'weight-required' });
    expect(labelSettingsFromDraft({ ...base, weight: '0' })).toEqual({ ok: false, problem: 'weight-invalid' });
  });

  it('should refuse a partial box and an out-of-range side, and accept no box at all', () => {
    expect(labelSettingsFromDraft({ ...base, box: '30 × 20' })).toEqual({ ok: false, problem: 'box-invalid' });
    expect(labelSettingsFromDraft({ ...base, box: '30 × 20 × 900' })).toEqual({ ok: false, problem: 'box-range' });
    expect(labelSettingsFromDraft({ ...base, box: '' })).toMatchObject({ ok: true });
  });

  it('should keep a typed carrier code untouched', () => {
    expect(labelSettingsFromDraft({ ...base, size: 'custom', customTemplate: 'XL-9', box: '' })).toEqual({
      ok: true,
      settings: { parcelTemplate: 'XL-9', defaultWeightGrams: 1000 },
    });
  });
});
