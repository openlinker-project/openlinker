import type { IFulfillmentWorklistService } from '@openlinker/core/fulfillment';
import type { IOrderRecordService } from '@openlinker/core/orders';

import type { PackerSalesSpacesService } from '../../../users/packer-sales-spaces.service';
import { BenchAccessService } from './bench-access.service';

function setup(
  allowed: string[] | null,
  source = 'shop-a',
  assignedToUserId: string | null = null
) {
  const get = jest.fn().mockResolvedValue({ orderId: 'o-1', assignedToUserId });
  const sourcesOf = jest.fn().mockResolvedValue(['shop-b']);
  const service = new BenchAccessService(
    {
      allowedSources: () => Promise.resolve(allowed),
      sourcesOf,
    } as unknown as PackerSalesSpacesService,
    { get } as unknown as IFulfillmentWorklistService,
    {
      findByIds: () => Promise.resolve(source === '' ? [] : [{ sourceConnectionId: source }]),
    } as unknown as IOrderRecordService
  );
  return { service, get, sourcesOf };
}

describe('BenchAccessService', () => {
  it('should add nothing for a person who may see everything', async () => {
    const { service, get } = setup(null);
    expect(await service.filterFor('u')).toEqual({});
    expect(await service.mayOpen('u', 'w-1')).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });

  it('should narrow the list to the sales space such a person picked', async () => {
    expect(await setup(null).service.filterFor('u', 'b')).toEqual({
      orderSource: { connectionIds: ['shop-b'] },
    });
  });

  it('should not let a limited packer widen the list with a filter', async () => {
    const { service, sourcesOf } = setup(['shop-a']);
    expect(await service.filterFor('u', 'b')).toEqual({
      orderSource: { connectionIds: ['shop-a'], orAssignedToUserId: 'u' },
    });
    expect(sourcesOf).not.toHaveBeenCalled();
  });

  it.each<[string, string, string | null, boolean]>([
    ['an order of their sales space', 'shop-a', null, true],
    ['an order of another one', 'shop-b', null, false],
    ['an order of another one, already theirs', 'shop-b', 'u', true],
    ['an order of another one, of a colleague', 'shop-b', 'v', false],
    ['an order that is gone', '', null, false],
  ])('should decide about %s', async (_name, source, assigned, open) => {
    expect(await setup(['shop-a'], source, assigned).service.mayOpen('u', 'w-1')).toBe(open);
  });
});
