import type { FulfillmentWorkView } from '@openlinker/core/fulfillment';
import { OrderAlreadyOnHoldError, type IOrderHoldService, type IOrderNoteService } from '@openlinker/core/orders';
import type { IProductsService } from '@openlinker/core/products';

import type { IBenchParcelService } from '../interfaces/bench-parcel.service.interface';
import type { BenchPackingPolicyResolver } from '../services/bench-packing-policy.resolver';
import {
  BenchShortfallRefusedError,
  BenchShortfallService,
} from '../services/bench-shortfall.service';

function work(over: Partial<FulfillmentWorkView> = {}): FulfillmentWorkView {
  return {
    id: 'w1',
    orderId: 'o1',
    version: 3,
    status: 'open',
    requestStatus: 'accepted',
    activeHolds: [],
    parcelClosedAt: null,
    assignedToUserId: null,
    selfServeEligible: true,
    lines: [
      { id: 'l1', orderLineId: 'ol1', productVariantId: 'v1', totalQuantity: 2, fulfilledQuantity: 0, cancelledQuantity: 0 },
    ],
    ...over,
  } as unknown as FulfillmentWorkView;
}

function build(w: FulfillmentWorkView, placeImpl?: jest.Mock, shelf: 'hold' | 'report' = 'hold') {
  const place = placeImpl ?? jest.fn().mockResolvedValue({});
  const create = jest.fn().mockResolvedValue({});
  const getParcel = jest.fn().mockResolvedValue({ workId: 'w1' });
  const service = new BenchShortfallService(
    { getWorkForDocuments: jest.fn().mockResolvedValue(w), getParcel } as unknown as IBenchParcelService,
    { place } as unknown as IOrderHoldService,
    { create } as unknown as IOrderNoteService,
    {
      getVariantsByIds: jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1', sku: 'S1' }]),
      getProductsByIds: jest.fn().mockResolvedValue([{ id: 'p1', name: 'Słuchawki' }]),
    } as unknown as IProductsService,
    {
      resolve: jest.fn().mockResolvedValue({ doneCheck: 'printed', afterDone: 'stay', shelf, labelAtAcceptance: false }),
    } as unknown as BenchPackingPolicyResolver
  );
  return { service, place, create, getParcel };
}

const base = { workId: 'w1', workLineId: 'l1', viewerId: 'u1', version: 3 };

describe('BenchShortfallService (#4364, #4365)', () => {
  it('should place a stock-shortfall hold as the packer and answer the parcel', async () => {
    const { service, place, getParcel } = build(work());

    await service.placeHold(base);

    expect(place).toHaveBeenCalledWith(
      expect.objectContaining({
        internalOrderId: 'o1',
        reason: 'stock-shortfall',
        placedBy: { kind: 'user', userId: 'u1' },
        note: expect.stringContaining('Słuchawki'),
      })
    );
    expect(getParcel).toHaveBeenCalledWith('w1');
  });

  it.each([
    ['locked to another packer', work({ selfServeEligible: false, assignedToUserId: 'other' }), 'not-claimable-by-viewer'],
    ['closed', work({ parcelClosedAt: new Date() }), 'parcel-closed'],
    ['already held', work({ activeHolds: [{}] as never }), 'already-held'],
    ['cancelled', work({ status: 'cancelled' }), 'not-packable'],
  ])('should refuse a hold on a parcel that is %s', async (_label, w, reason) => {
    const { service, place } = build(w);

    await expect(service.placeHold(base)).rejects.toMatchObject({ reason });
    expect(place).not.toHaveBeenCalled();
  });

  it('should refuse a stale version and an unknown line', async () => {
    const { service } = build(work());

    await expect(service.placeHold({ ...base, version: 1 })).rejects.toMatchObject({ reason: 'version-conflict' });
    await expect(service.placeHold({ ...base, workLineId: 'zz' })).rejects.toBeInstanceOf(BenchShortfallRefusedError);
  });

  it('should map a hold that raced in to already-held', async () => {
    const { service } = build(work(), jest.fn().mockRejectedValue(new OrderAlreadyOnHoldError('o1', 'h1')));

    await expect(service.placeHold(base)).rejects.toMatchObject({ reason: 'already-held' });
  });

  it('should refuse a hold when the packing policy says report', async () => {
    const { service, place } = build(work(), undefined, 'report');

    await expect(service.placeHold(base)).rejects.toMatchObject({ reason: 'policy-report-only' });
    expect(place).not.toHaveBeenCalled();
  });

  it('should still take a report when the packing policy says hold', async () => {
    const { service, create } = build(work(), undefined, 'hold');

    await service.reportNotFound({ workId: 'w1', workLineId: 'l1', viewerId: 'u1', viewerUsername: 'Kasia' });

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('should write a packer-visible note with a server-composed sentence and no free text', async () => {
    const { service, create } = build(work());

    await service.reportNotFound({ workId: 'w1', workLineId: 'l1', viewerId: 'u1', viewerUsername: 'Kasia' });

    expect(create).toHaveBeenCalledWith('o1', 'u1', 'Kasia', expect.stringContaining('Słuchawki'), true);
  });
});
