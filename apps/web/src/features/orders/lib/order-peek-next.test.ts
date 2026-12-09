import { describe, expect, it } from 'vitest';
import {
  canOfferGenerateLabel,
  paymentBlocksDispatch,
  selectOrderPeekNextKind,
  type LabelOfferInput,
  type OrderPeekNextInput,
} from './order-peek-next';

const TO_PACK: OrderPeekNextInput = {
  cancelled: false,
  needsAttention: false,
  fulfillmentState: 'not-shipped',
  paymentStatus: 'paid',
  ownedByDestination: false,
  packedAt: null,
  onPackBench: false,
};

describe('selectOrderPeekNextKind', () => {
  it('should be "to-pack" for a paid order nobody has packed yet', () => {
    expect(selectOrderPeekNextKind(TO_PACK)).toBe('to-pack');
  });

  it('should follow the precedence when every condition holds at once', () => {
    // Each step switches one condition off, so the next one in line wins.
    const all: OrderPeekNextInput = {
      cancelled: true,
      needsAttention: true,
      fulfillmentState: 'delivered',
      paymentStatus: 'awaiting',
      ownedByDestination: true,
      packedAt: '2026-12-01T10:00:00Z',
      onPackBench: true,
    };
    expect(selectOrderPeekNextKind(all)).toBe('cancelled');
    expect(selectOrderPeekNextKind({ ...all, cancelled: false })).toBe('attention');
    const healthy = { ...all, cancelled: false, needsAttention: false };
    expect(selectOrderPeekNextKind(healthy)).toBe('delivered');
    expect(selectOrderPeekNextKind({ ...healthy, fulfillmentState: 'dispatched' })).toBe('dispatched');
    const unshipped = { ...healthy, fulfillmentState: 'not-shipped' as const };
    expect(selectOrderPeekNextKind(unshipped)).toBe('unpaid');
    const paid = { ...unshipped, paymentStatus: 'paid' as const };
    expect(selectOrderPeekNextKind(paid)).toBe('shop');
    expect(selectOrderPeekNextKind({ ...paid, ownedByDestination: false })).toBe('packed');
    expect(selectOrderPeekNextKind({ ...paid, ownedByDestination: false, packedAt: null })).toBe('bench');
  });

  it('should treat a refunded payment as blocking, and cash on delivery as not', () => {
    expect(selectOrderPeekNextKind({ ...TO_PACK, paymentStatus: 'refunded' })).toBe('unpaid');
    expect(selectOrderPeekNextKind({ ...TO_PACK, paymentStatus: 'cod' })).toBe('to-pack');
    expect(selectOrderPeekNextKind({ ...TO_PACK, paymentStatus: undefined })).toBe('to-pack');
  });

  it('should report a shipped order as shipped even while its payment still blocks dispatch', () => {
    expect(selectOrderPeekNextKind({ ...TO_PACK, fulfillmentState: 'dispatched', paymentStatus: 'awaiting' })).toBe(
      'dispatched',
    );
  });
});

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
