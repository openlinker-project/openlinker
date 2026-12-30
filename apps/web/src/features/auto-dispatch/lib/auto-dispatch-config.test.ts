/**
 * Automatic label config - unit specs (#2729)
 */
import { describe, expect, it } from 'vitest';

import {
  autoDispatchValue,
  hasUnrecognisedTrigger,
  readAutoDispatchForm,
  readAutoDispatchTrigger,
  toAutoDispatchSettings,
  toPreviewRequest,
} from './auto-dispatch-config';

const EMPTY_DRAFT = { template: '', lengthCm: '', widthCm: '', heightCm: '', weightKg: '' };

describe('readAutoDispatchForm', () => {
  it('should read an absent or malformed key as off, on acceptance and empty', () => {
    const empty = {
      enabled: false,
      trigger: 'on-accept',
      parcel: { draft: EMPTY_DRAFT, customTemplate: false },
    };
    expect(readAutoDispatchForm(undefined)).toEqual(empty);
    expect(readAutoDispatchForm({ autoDispatch: 'yes' })).toEqual(empty);
    expect(
      readAutoDispatchForm({ autoDispatch: { enabled: 'true', defaultWeightGrams: -5 } })
    ).toEqual(empty);
  });

  it('should show the stored grams and millimetres in kilograms and centimetres', () => {
    expect(
      readAutoDispatchForm({
        autoDispatch: {
          enabled: true,
          trigger: 'on-parcel-closed',
          parcelTemplate: 'small',
          defaultWeightGrams: 500,
          lengthMm: 305,
          widthMm: 200,
          heightMm: 100,
        },
      })
    ).toEqual({
      enabled: true,
      trigger: 'on-parcel-closed',
      parcel: {
        draft: {
          template: 'small',
          lengthCm: '30.5',
          widthCm: '20',
          heightCm: '10',
          weightKg: '0.5',
        },
        customTemplate: false,
      },
    });
  });

  it('should open a carrier code outside the listed sizes as a typed code', () => {
    const form = readAutoDispatchForm({ autoDispatch: { parcelTemplate: 'XL-7' } });
    expect(form.parcel.customTemplate).toBe(true);
    expect(form.parcel.draft.template).toBe('XL-7');
  });
});

describe('the trigger', () => {
  it('should read an unknown value as the default and report it', () => {
    const config = { autoDispatch: { trigger: 'whenever' } };
    expect(readAutoDispatchTrigger(config)).toBe('on-accept');
    expect(hasUnrecognisedTrigger(config)).toBe(true);
  });

  it('should not report an absent or a known one', () => {
    expect(hasUnrecognisedTrigger({})).toBe(false);
    expect(hasUnrecognisedTrigger({ autoDispatch: { trigger: null } })).toBe(false);
    expect(hasUnrecognisedTrigger({ autoDispatch: { trigger: 'on-parcel-closed' } })).toBe(false);
  });
});

describe('writing', () => {
  const form = (draft: Partial<typeof EMPTY_DRAFT>) => ({
    enabled: true,
    trigger: 'on-accept' as const,
    parcel: { draft: { ...EMPTY_DRAFT, ...draft }, customTemplate: false },
  });

  it('should write wire units and leave a cleared field out, never null', () => {
    expect(toAutoDispatchSettings(form({ weightKg: '0.5', template: 'small' }))).toEqual({
      enabled: true,
      trigger: 'on-accept',
      parcelTemplate: 'small',
      defaultWeightGrams: 500,
    });
    expect(toAutoDispatchSettings(form({}))).toEqual({ enabled: true, trigger: 'on-accept' });
  });

  it('should round-trip what it read', () => {
    const stored = {
      enabled: true,
      trigger: 'on-parcel-closed',
      parcelTemplate: 'large',
      defaultWeightGrams: 1250,
      lengthMm: 300,
      widthMm: 200,
      heightMm: 100,
    };
    expect(toAutoDispatchSettings(readAutoDispatchForm({ autoDispatch: stored }))).toEqual(stored);
  });

  it('should drop a cleared weight and carry a key this screen does not own', () => {
    const config = {
      autoDispatch: { enabled: true, defaultWeightGrams: 300, somethingNew: { a: 1 } },
      baseUrl: 'x',
    };
    expect(autoDispatchValue(config, toAutoDispatchSettings(form({})))).toEqual({
      enabled: true,
      trigger: 'on-accept',
      somethingNew: { a: 1 },
    });
  });

  it('should preview the parcel only, not the switch or the moment', () => {
    expect(toPreviewRequest(toAutoDispatchSettings(form({ weightKg: '0.25' })), 10)).toEqual({
      defaultWeightGrams: 250,
      limit: 10,
    });
  });
});
