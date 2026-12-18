import { describe, expect, it } from 'vitest';
import { describeProtocolCarriers } from './protocol-carrier-label';

describe('describeProtocolCarriers', () => {
  it('should name every distinct carrier of a broker group in first-seen order', () => {
    expect(describeProtocolCarriers(['dpd', 'ups', 'dpd'], 'Carrier')).toBe('DPD, UPS');
  });

  it('should name the single carrier of a one-carrier group', () => {
    expect(describeProtocolCarriers(['inpost', 'inpost'], 'Carrier')).toBe('InPost');
  });

  it('should fall back when no shipment names a carrier', () => {
    expect(describeProtocolCarriers([null, null], 'Carrier')).toBe('Carrier');
  });
});
