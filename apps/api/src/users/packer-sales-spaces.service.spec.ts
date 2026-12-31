import type { IFulfillmentWorklistService } from '@openlinker/core/fulfillment';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import { SalesSpaceNotFoundError, type ISalesSpacesService } from '@openlinker/core/sales-spaces';

import { PackerSalesSpacesService } from './packer-sales-spaces.service';
import type { IUserManagementService } from './user-management.service.interface';

function setup(given: readonly string[] | null, spaces = ['a', 'b']) {
  const setPackSalesSpaces = jest.fn().mockResolvedValue(undefined);
  const releaseUnstarted = jest.fn().mockResolvedValue(0);
  const service = new PackerSalesSpacesService(
    {
      getPackSalesSpaces: jest.fn().mockResolvedValue(given),
      setPackSalesSpaces,
    } as unknown as IUserManagementService,
    {
      list: jest.fn().mockResolvedValue(spaces.map((id) => ({ id }))),
    } as unknown as ISalesSpacesService,
    {
      list: ({ status }: { status?: string } = {}) =>
        Promise.resolve(
          status === 'archived'
            ? [{ id: 'old-shop-a', salesSpaceId: 'a' }]
            : [
                { id: 'shop-a', salesSpaceId: 'a' },
                { id: 'shop-b', salesSpaceId: 'b' },
                { id: 'shop-of-nobody', salesSpaceId: null },
                { id: 'oms', salesSpaceId: null, platformType: 'openlinker' },
              ]
        ),
    } as unknown as ConnectionPort,
    { releaseUnstarted } as unknown as IFulfillmentWorklistService
  );
  return { service, setPackSalesSpaces, releaseUnstarted };
}

describe('PackerSalesSpacesService', () => {
  it.each<[string, readonly string[] | null, string[]]>([
    ['nobody chose anything', null, ['a', 'b']],
    ['there is only one sales space', ['a'], ['a']],
  ])('should close nothing when %s', async (_name, given, spaces) => {
    expect(await setup(given, spaces).service.allowedSources('u')).toBeNull();
  });

  // The OMS connection brings in no orders, so leaving it out loses none.
  it('should allow the connections of the given sales spaces, archived too, and none without a space', async () => {
    expect(await setup(['a']).service.allowedSources('u')).toEqual(['shop-a', 'old-shop-a']);
    expect(await setup([]).service.allowedSources('u')).toEqual([]);
  });

  it('should hand back unstarted parcels only when something is closed', async () => {
    const limited = setup(['a']);
    await limited.service.set('u', ['a', 'a']);
    expect(limited.setPackSalesSpaces).toHaveBeenCalledWith('u', ['a']);
    expect(limited.releaseUnstarted).toHaveBeenCalledWith('u', ['shop-a', 'old-shop-a']);

    const open = setup(null);
    await open.service.set('u', null);
    expect(open.releaseUnstarted).not.toHaveBeenCalled();
  });

  it('should refuse a sales space that does not exist and save nothing', async () => {
    const { service, setPackSalesSpaces } = setup(null);
    await expect(service.set('u', ['a', 'gone'])).rejects.toBeInstanceOf(SalesSpaceNotFoundError);
    expect(setPackSalesSpaces).not.toHaveBeenCalled();
  });
});
