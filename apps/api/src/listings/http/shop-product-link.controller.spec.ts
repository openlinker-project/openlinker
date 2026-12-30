/**
 * Shop Product Link Controller - unit tests (#4729)
 *
 * The wire shape and the error codes.
 *
 * @module apps/api/src/listings/http
 */
import {
  ShopProductLinkBlockedException,
  ShopProductLinkBusyException,
  ShopProductLinkNotFoundException,
  type IShopProductLinkService,
  type ShopProductLink,
} from '@openlinker/core/listings';

import type { AuthenticatedUser } from '../../auth/auth.types';
import { ShopProductLinkController } from './shop-product-link.controller';

const AT = new Date('2026-12-30T10:00:00.000Z');
const USER = { id: 'user-1' } as AuthenticatedUser;

describe('ShopProductLinkController', () => {
  let links: jest.Mocked<IShopProductLinkService>;
  let controller: ShopProductLinkController;

  beforeEach(() => {
    links = {
      getOverview: jest.fn(),
      list: jest.fn(),
      startCheck: jest.fn().mockResolvedValue(undefined),
      approve: jest.fn().mockResolvedValue({ linked: 1, refused: 0 }),
      approveAllSuggested: jest.fn().mockResolvedValue(undefined),
      linkNextSuggested: jest.fn(),
      unlink: jest.fn().mockResolvedValue(undefined),
      listAttention: jest.fn(),
    };
    controller = new ShopProductLinkController(links);
  });

  it('should return the check without its internals', async () => {
    const counts = { suggested: 2, unclear: 1, unmatched: 0, linked: 0 };
    links.getOverview.mockResolvedValue({
      blocker: null,
      counts,
      check: {
        connectionId: 'shop',
        checkId: 'check-1',
        phase: 'ready',
        cursor: 'secret',
        step: 2,
        readCount: 3,
        approvedByUserId: 'user-1',
        startedAt: AT,
        finishedAt: AT,
        failedAt: null,
        updatedAt: AT,
      },
    });

    expect(await controller.getOverview('shop')).toEqual({
      blocker: null,
      counts,
      check: {
        checkId: 'check-1',
        phase: 'ready',
        readCount: 3,
        startedAt: AT.toISOString(),
        finishedAt: AT.toISOString(),
        failedAt: null,
      },
    });
  });

  it('should offer to remove only a link that was approved', async () => {
    const link = { id: 'row', status: 'linked', reason: 'several-in-shop' } as ShopProductLink;
    links.list.mockResolvedValue([
      { link: { ...link, approvedAt: AT }, variants: [] },
      { link: { ...link, approvedAt: null }, variants: [] },
    ]);

    const rows = await controller.list('shop', { status: 'linked', limit: 25, offset: 0 });

    expect(rows.map(({ removable, reason }) => ({ removable, reason }))).toEqual([
      { removable: true, reason: null },
      { removable: false, reason: null },
    ]);
  });

  it('should pass the user who approves', async () => {
    const pairs = [{ linkId: 'row', variantId: 'v1' }];

    await controller.approve('shop', { links: pairs }, USER);
    await controller.approveAll('shop', USER);

    expect(links.approve).toHaveBeenCalledWith('shop', pairs, 'user-1');
    expect(links.approveAllSuggested).toHaveBeenCalledWith('shop', 'user-1');
  });

  it.each([
    [new ShopProductLinkBusyException('shop'), 409, 'SHOP_PRODUCT_LINK_BUSY'],
    [
      new ShopProductLinkBlockedException('shop', 'no-master-catalogue'),
      409,
      'SHOP_PRODUCT_LINK_NEEDS_MASTER',
    ],
    [
      new ShopProductLinkBlockedException('shop', 'shop-not-supported'),
      409,
      'SHOP_PRODUCT_LINK_UNSUPPORTED',
    ],
    [new ShopProductLinkNotFoundException('shop', 'row'), 404, 'SHOP_PRODUCT_LINK_NOT_FOUND'],
  ])('should answer %s with a code of its own', async (error, status, code) => {
    links.unlink.mockRejectedValue(error);

    await expect(controller.unlink('shop', 'row')).rejects.toMatchObject({
      status,
      response: expect.objectContaining({ code }) as unknown,
    });
  });
});
