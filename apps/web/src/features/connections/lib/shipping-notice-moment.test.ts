/**
 * readTrackingNoticeMoment tests (#4465)
 *
 * @module features/connections/lib
 */
import { describe, expect, it } from 'vitest';
import { readTrackingNoticeMoment } from './shipping-notice-moment';

describe('readTrackingNoticeMoment', () => {
  it('should read the handover default when nothing is stored', () => {
    expect(readTrackingNoticeMoment(null)).toBe('on-handover');
    expect(readTrackingNoticeMoment({})).toBe('on-handover');
    expect(readTrackingNoticeMoment({ shipping: {} })).toBe('on-handover');
  });

  it('should read the label moment only from the literal value', () => {
    expect(readTrackingNoticeMoment({ shipping: { trackingNoticeMoment: 'on-label' } })).toBe('on-label');
    expect(readTrackingNoticeMoment({ shipping: { trackingNoticeMoment: 'on-handover' } })).toBe('on-handover');
  });

  it.each([true, 'ON-LABEL', 1, null])('should read the handover default for the malformed value %p', (raw) => {
    expect(readTrackingNoticeMoment({ shipping: { trackingNoticeMoment: raw } })).toBe('on-handover');
  });

  it('should read the handover default when the namespace is not an object', () => {
    expect(readTrackingNoticeMoment({ shipping: 'on-label' })).toBe('on-handover');
    expect(readTrackingNoticeMoment({ shipping: ['on-label'] })).toBe('on-handover');
  });
});
