/**
 * Fulfilment Routing Eligibility — spec (#3487, #3488, #3455, #4452)
 */
import {
  isFulfillmentRoutingSkipReason,
  isOrderFromOwnShop,
  isOrderMirroredBeforeRouting,
  isOrderFulfilledBySource,
  isOrderShippedElsewhere,
  readOwnShopOrdersBypassRouting,
} from './fulfillment-routing-eligibility.types';

describe('readOwnShopOrdersBypassRouting', () => {
  it('should read the literal true as true', () => {
    expect(readOwnShopOrdersBypassRouting({ ownShopOrdersBypassRouting: true })).toBe(true);
  });

  // #4452: a malformed value must route the order, never skip it silently.
  it.each([
    ['an absent key', {}],
    ['false', { ownShopOrdersBypassRouting: false }],
    ['the string "true"', { ownShopOrdersBypassRouting: 'true' }],
    ['the number 1', { ownShopOrdersBypassRouting: 1 }],
    ['null', { ownShopOrdersBypassRouting: null }],
  ])('should read %s as false', (_label, config) => {
    expect(readOwnShopOrdersBypassRouting(config)).toBe(false);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'ownShopOrdersBypassRouting'],
  ])('should read a %s config as false', (_label, config) => {
    expect(readOwnShopOrdersBypassRouting(config)).toBe(false);
  });
});

describe('isOrderFromOwnShop', () => {
  const ownShop = {
    id: 'conn-shop',
    enabledCapabilities: ['ProductMaster', 'OrderSource'],
    config: { ownShopOrdersBypassRouting: true },
  };
  const marketplace = { id: 'conn-allegro', enabledCapabilities: ['OrderSource', 'OfferManager'] };

  it('should report true when the source has ProductMaster and is marked as packed in the shop', () => {
    expect(isOrderFromOwnShop([ownShop, marketplace], 'conn-shop')).toBe(true);
  });

  // #4452 default: a catalogue shop that was never answered is a sales channel,
  // so every connection that predates the question routes.
  it('should report false when the source has ProductMaster but carries no answer', () => {
    const channel = {
      id: 'conn-shop',
      enabledCapabilities: ['ProductMaster', 'OrderSource'],
      config: {},
    };
    expect(isOrderFromOwnShop([channel], 'conn-shop')).toBe(false);
  });

  it('should report false when the source has ProductMaster and is marked as packed in OpenLinker', () => {
    const channel = { ...ownShop, config: { ownShopOrdersBypassRouting: false } };
    expect(isOrderFromOwnShop([channel], 'conn-shop')).toBe(false);
  });

  // The question is only shown for a catalogue shop, so an answer the operator
  // can no longer see must not keep skipping orders.
  it('should report false when the source is marked as packed in the shop but ProductMaster is off', () => {
    const noCatalogue = { ...ownShop, enabledCapabilities: ['OrderSource'] };
    expect(isOrderFromOwnShop([noCatalogue], 'conn-shop')).toBe(false);
  });

  it('should report false when the source connection is not in the list', () => {
    expect(isOrderFromOwnShop([ownShop], 'conn-unknown')).toBe(false);
  });

  // Decided by the SOURCE connection alone - another connection being the
  // operator's own shop says nothing about where this order came from.
  it('should report false when the source is a marketplace and only another connection is an own shop', () => {
    expect(isOrderFromOwnShop([ownShop, marketplace], 'conn-allegro')).toBe(false);
  });
});

describe('isOrderShippedElsewhere', () => {
  it('should report true when a rule routes the delivery method to omp_fulfilled', () => {
    expect(isOrderShippedElsewhere({ source: 'rule', processorKind: 'omp_fulfilled' })).toBe(true);
  });

  // The resolver answers omp_fulfilled for EVERY order no rule covers; reading
  // that as "shipped elsewhere" would stop routing on every rule-less install.
  it('should report false for the omp_fulfilled default when no rule matched', () => {
    expect(isOrderShippedElsewhere({ source: 'default', processorKind: 'omp_fulfilled' })).toBe(
      false
    );
  });

  it('should report false when a rule routes the delivery method to an OL-managed carrier', () => {
    expect(isOrderShippedElsewhere({ source: 'rule', processorKind: 'ol_managed_carrier' })).toBe(
      false
    );
  });

  it('should report false when a rule routes the delivery method to the source broker', () => {
    expect(isOrderShippedElsewhere({ source: 'rule', processorKind: 'source_brokered' })).toBe(
      false
    );
  });

  // A failed routing read is not a positive answer: the order stays routed.
  it('should report false when the routing could not be resolved', () => {
    expect(isOrderShippedElsewhere(null)).toBe(false);
  });
});

describe('isOrderFulfilledBySource', () => {
  it('should be true only for a positive assertion', () => {
    expect(isOrderFulfilledBySource({ fulfilledBySource: true })).toBe(true);
  });

  it('should be false when the source did not assert it', () => {
    expect(isOrderFulfilledBySource({})).toBe(false);
    expect(isOrderFulfilledBySource({ fulfilledBySource: false })).toBe(false);
  });
});

describe('isOrderMirroredBeforeRouting', () => {
  it('should report true when any destination row is synced', () => {
    expect(isOrderMirroredBeforeRouting([{ status: 'failed' }, { status: 'synced' }])).toBe(true);
  });

  // `pending` (a hold withheld provisioning) and `failed` mean the destination
  // does NOT have the order, so it may still be routed.
  it('should report false when no destination row is synced', () => {
    expect(isOrderMirroredBeforeRouting([{ status: 'failed' }, { status: 'pending' }])).toBe(false);
  });

  it('should report false for a first ingestion with no record yet', () => {
    expect(isOrderMirroredBeforeRouting(undefined)).toBe(false);
    expect(isOrderMirroredBeforeRouting(null)).toBe(false);
    expect(isOrderMirroredBeforeRouting([])).toBe(false);
  });
});

describe('isFulfillmentRoutingSkipReason', () => {
  it('should accept every declared reason', () => {
    for (const reason of [
      'own-shop-order',
      'shipped-by-other-system',
      'mirrored-before-routing',
      'source-fulfilled',
    ]) {
      expect(isFulfillmentRoutingSkipReason(reason)).toBe(true);
    }
  });

  // A value written by a newer release must read as "no reason", not widen the union.
  it('should reject an unrecognised or non-string value', () => {
    expect(isFulfillmentRoutingSkipReason('routed-by-mars')).toBe(false);
    expect(isFulfillmentRoutingSkipReason(null)).toBe(false);
    expect(isFulfillmentRoutingSkipReason(3)).toBe(false);
  });
});
