import { describe, expect, it } from 'vitest';
import {
  canOfferGenerateLabel,
  paymentBlocksDispatch,
  type LabelOfferInput,
} from './order-peek-next';

describe('payment gate', () => {
  const OFFER: LabelOfferInput = {
    fulfillmentState: 'not-shipped',
    cancelled: false,
    paymentStatus: 'paid',
    hasLiveCarrierRoute: true,
  };

  it('should block dispatch only for awaiting and refunded payments', () => {
    expect(paymentBlocksDispatch('awaiting')).toBe(true);
    expect(paymentBlocksDispatch('refunded')).toBe(true);
    expect(paymentBlocksDispatch('paid')).toBe(false);
    expect(paymentBlocksDispatch('cod')).toBe(false);
    expect(paymentBlocksDispatch(undefined)).toBe(false);
  });

  it('should offer a label for a paid, unshipped order with a live carrier route', () => {
    expect(canOfferGenerateLabel(OFFER)).toBe(true);
  });

  it('should not offer a label while payment blocks dispatch', () => {
    expect(canOfferGenerateLabel({ ...OFFER, paymentStatus: 'awaiting' })).toBe(false);
    expect(canOfferGenerateLabel({ ...OFFER, paymentStatus: 'refunded' })).toBe(false);
  });

  it('should not offer a label once shipped, when cancelled, on the pack bench, without a route or capability', () => {
    expect(canOfferGenerateLabel({ ...OFFER, fulfillmentState: 'dispatched' })).toBe(false);
    expect(canOfferGenerateLabel({ ...OFFER, fulfillmentState: 'unavailable' })).toBe(false);
    expect(canOfferGenerateLabel({ ...OFFER, cancelled: true })).toBe(false);
    expect(canOfferGenerateLabel({ ...OFFER, onPackBench: true })).toBe(false);
    expect(canOfferGenerateLabel({ ...OFFER, hasLiveCarrierRoute: false })).toBe(false);
    expect(canOfferGenerateLabel({ ...OFFER, hasShippingCapability: false })).toBe(false);
  });
});
