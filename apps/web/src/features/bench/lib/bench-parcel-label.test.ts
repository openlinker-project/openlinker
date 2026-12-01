import { describe, expect, it } from 'vitest';

import { describeBenchParcel, isReadableBenchReference } from './bench-parcel-label';

const copy = {
  numbered: 'parcel {ref}',
  forBuyer: 'the parcel for {buyer}',
  numberedObject: 'parcel {ref}',
  forBuyerObject: 'the parcel for {buyer}',
};
const UUID = '0146d2d0-de98-11f1-8838-953ce15c5119';

describe('describeBenchParcel', () => {
  it('should use the order number when it is short and readable', () => {
    expect(describeBenchParcel(copy, 'OL-4471', 'Anna')).toBe('parcel OL-4471');
  });

  it('should fall back to the buyer when the reference is a UUID', () => {
    expect(describeBenchParcel(copy, UUID, 'Test Test')).toBe('the parcel for Test Test');
  });

  it('should fall back to the buyer when the reference is too long', () => {
    expect(describeBenchParcel(copy, 'ALLEGRO-0123456789', 'Anna')).toBe('the parcel for Anna');
  });

  it('should capitalise a phrase that opens a sentence', () => {
    expect(describeBenchParcel(copy, UUID, 'Test Test', { capitalise: true })).toBe(
      'The parcel for Test Test'
    );
  });

  it('should shorten the reference when there is no buyer either', () => {
    expect(describeBenchParcel(copy, UUID, null)).toBe('parcel 0146d2d0…');
  });

  it('should use the object forms after a verb', () => {
    const pl = { ...copy, numberedObject: 'paczkę {ref}', forBuyerObject: 'paczkę dla {buyer}' };
    expect(describeBenchParcel(pl, UUID, 'Test', { object: true })).toBe('paczkę dla Test');
  });
});

describe('isReadableBenchReference', () => {
  it('should reject empty, UUID-shaped and long references', () => {
    expect(isReadableBenchReference('')).toBe(false);
    expect(isReadableBenchReference(UUID)).toBe(false);
    expect(isReadableBenchReference('12345678901234567')).toBe(false);
    expect(isReadableBenchReference('123456789')).toBe(true);
  });
});
