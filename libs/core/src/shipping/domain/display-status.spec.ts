/**
 * The TypeScript half of the display-status rule (#4662), run over the shared
 * table. Here and not in `orders`, because the parcel facts are built from a
 * real carrier code by the shipping context.
 */
import {
  OrderRecord,
  deriveOrderDisplayStatus,
  normalizeDeliveryTime,
  readDeliverBy,
  readOrderParcel,
  readOrderParcelContext,
  readParcelDisplayStatus,
  resolveDoNotSend,
} from '@openlinker/core/orders';
import type { OrderDisplayFacts } from '@openlinker/core/orders';
import {
  DISPLAY_STATUS_FIXTURES,
  DISPLAY_STATUS_NOW as NOW,
  DISPLAY_STATUS_ORDER_TOTAL,
} from '@openlinker/core/orders/testing';
import type { DisplayStatusFixture } from '@openlinker/core/orders/testing';

import { carrierRefusalText, toParcelFacts } from './parcel-facts';

const MINUTE = 60_000;

function context(order: NonNullable<DisplayStatusFixture['order']>) {
  const record = Object.assign(Object.create(OrderRecord.prototype) as OrderRecord, {
    cancelledAt: order.cancelled ? NOW : null,
    activeHoldReason: order.held ? 'operator' : null,
    orderSnapshot: {
      paymentStatus: order.paymentStatus,
      deliveryTime: order.deliverBy ? { to: order.deliverBy } : undefined,
    },
    totalAmount: DISPLAY_STATUS_ORDER_TOTAL,
    currency: 'PLN',
    taxTreatment: 'inclusive',
    totalTaxTreatment: null,
  });
  const refunds =
    order.refunded === undefined
      ? null
      : { count: 1, totalAmount: String(order.refunded), currency: 'PLN' };
  return readOrderParcelContext(record, refunds);
}

function read(fixture: DisplayStatusFixture) {
  const order = fixture.order ?? {};
  const ctx = context(order);
  const parcels = (fixture.parcels ?? []).map((p, i) =>
    toParcelFacts({
      id: `ol_shipment_${i}`,
      status: p.status,
      direction: p.direction ?? 'outbound',
      providerCode: p.providerCode ?? null,
      errorMessage: p.errorMessage ?? null,
      providerFieldErrors: null,
      supersededAt: p.superseded ? NOW : null,
      labelReason: p.secondParcel ? 'second-parcel' : p.replaces !== undefined ? 'replacement' : null,
      replacesShipmentId: p.replaces !== undefined ? `ol_shipment_${p.replaces}` : null,
      createdAt: new Date(NOW.getTime() - (60 - i) * MINUTE),
    })
  );
  const facts: OrderDisplayFacts = {
    ...ctx,
    recordStatus: order.recordStatus ?? 'ready',
    copyFailed: order.copyFailed ?? false,
    placedAt: new Date(NOW.getTime() - (order.placedDaysAgo ?? 0) * 24 * 60 * MINUTE),
    fulfillmentBlockReason: order.blockReason ?? null,
    amending: (order.openAmendment ?? false) && !order.fulfillmentState,
    fulfillmentState: order.fulfillmentState ?? null,
    channelShips: order.channelShips ?? false,
    packStage: order.packStage ?? null,
  };
  return { ctx, parcels, facts };
}

describe('display status rule', () => {
  it.each(DISPLAY_STATUS_FIXTURES.map((f) => [f.name, f] as const))(
    'should read the order and its parcels: %s',
    (_name, fixture) => {
      const { ctx, parcels, facts } = read(fixture);

      const order = deriveOrderDisplayStatus(facts, readOrderParcel(parcels, ctx, NOW), NOW);
      expect([order.kind, order.reason]).toEqual(fixture.expected);

      (fixture.parcels ?? []).forEach((seed, i) => {
        const display = readParcelDisplayStatus(parcels[i], ctx, NOW);
        expect([display.kind, display.reason]).toEqual(seed.expected);
        expect(resolveDoNotSend(parcels[i], ctx.stop)).toBe(seed.doNotSend ?? null);
      });
    }
  );

  it('should say the parcel could not be read instead of inviting a second label', () => {
    const { facts } = read({ name: 'x', order: { fulfillmentState: 'dispatched' }, expected: ['sent', 'parcel-unread'] });
    expect(deriveOrderDisplayStatus(facts, undefined, NOW)).toEqual({
      kind: 'sent',
      reason: 'parcel-unread',
    });
    expect(deriveOrderDisplayStatus(facts, null, NOW)).toEqual({ kind: 'todo', reason: 'no-label' });
    expect(
      deriveOrderDisplayStatus({ ...facts, fulfillmentState: 'delivered' }, undefined, NOW).kind
    ).toBe('done');
  });

  it('should bring a held order back to todo once the hold is gone', () => {
    const label = { status: 'generated', expected: ['todo', 'label-ready'] } as const;
    const seed = (held?: true) =>
      read({ name: 'x', order: { held }, parcels: [label], expected: ['todo', 'label-ready'] });
    const kind = ({ ctx, parcels, facts }: ReturnType<typeof read>) =>
      deriveOrderDisplayStatus(facts, readOrderParcel(parcels, ctx, NOW), NOW).kind;
    expect(kind(seed(true))).toBe('hold');
    expect(kind(seed())).toBe('todo');
  });
});

describe('delivery deadline', () => {
  it.each([
    [{ to: '2026-12-28T10:00:00+01:00' }, '2026-12-28T09:00:00.000Z'],
    [{ to: '2026-12-28' }, '2026-12-28T23:59:59.999Z'],
  ])('should keep %j', (window, expected) => {
    expect(readDeliverBy(normalizeDeliveryTime(window))?.toISOString()).toBe(expected);
  });

  it.each([undefined, {}, { to: 'soon' }, { to: '2026-02-31' }])('should drop %j', (window) => {
    expect(normalizeDeliveryTime(window)).toBeUndefined();
    expect(readDeliverBy(undefined)).toBeNull();
  });
});

// The three bodies the InPost sandbox really answers with.
describe('carrierRefusalText', () => {
  const generic = 'There are some validation errors. Check details object for more info.';

  it.each([
    ['a refused phone', { phone: ['invalid'] }, 'receiver.phone: invalid'],
    ['an unknown locker', { target_point: ['does_not_exist'] }, 'target_point: does_not_exist'],
    ['no field named', null, generic],
  ])('should say what was refused: %s', (_name, providerFieldErrors, expected) => {
    expect(carrierRefusalText({ errorMessage: generic, providerFieldErrors })).toBe(expected);
  });
});
