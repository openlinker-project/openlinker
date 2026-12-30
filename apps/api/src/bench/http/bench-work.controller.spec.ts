/**
 * Bench work controller (#2416, `W3b-3`)
 */
import { Reflector } from '@nestjs/core';

import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import type { IBenchWorkService } from '../application/interfaces/bench-work.service.interface';
import type { BenchWorkListView } from '../application/types/bench-work.types';
import { BenchWorkController } from './bench-work.controller';

function view(over: Partial<BenchWorkListView> = {}): BenchWorkListView {
  return {
    works: [
      {
        workId: 'w-1',
        version: 5,
        orderId: 'ol_order_1',
        orderReference: 'OL-4471',
        buyerName: 'Jan Wiśniewski',
        dispatchByAt: '2026-09-04T16:00:00Z',
        parcelIndex: 1,
        parcelTotal: 2,
        lineCount: 2,
        isGiftOrder: false,
        assignedToUserId: null,
        channel: { connectionId: 'c-1', name: 'Main shop', platformType: 'prestashop', salesSpace: null },
        giftUnits: 1,
        // #3415 - the rail leads with what is in the box. Two named lines and
        // one un-resolvable variant, because `null` is a real answer here and
        // the projection must carry it through rather than drop the row.
        items: [
          { name: 'Linen tea towel', quantity: 2, imageUrl: '/v1/products/ol_product_1/image/0' },
          { name: null, quantity: 1, imageUrl: null },
        ],
        unitsToVerify: 6,
        state: 'packable',
        holdReason: null,
        holdPlacedAt: null,
        expeditedAt: null,
        supportedActions: ['expedite'],
        assignmentState: 'unassigned',
        claimable: true,
        completedAt: null,
        hasBuyerNote: true,
        buyerNoteAcknowledgedAt: '2026-09-25T14:31:00.000Z',
      },
    ],
    executorName: 'Warehouse packing',
    routing: { ready: true },
    total: 1,
    ...over,
  };
}

function controllerFor(result: BenchWorkListView): BenchWorkController {
  const bench: IBenchWorkService = {
    listBenchWork: jest.fn().mockResolvedValue(result),
    claimNext: jest.fn(),
    listPackedToday: jest.fn(),
    getMetrics: jest.fn(),
  };
  return new BenchWorkController(bench);
}

describe('BenchWorkController (#2416)', () => {
  it('should admit exactly admin, operator, packer and viewer', () => {
    // A packer must reach it — this is the first route in the tree granted to
    // that role. `viewer` was refused until #3734 because the row carries a buyer
    // name; it now reads it as a preview, since a viewer already holds
    // `orders:read` and `customers:read` and sees that name on /orders. Every
    // write stays closed to it.
    const roles = new Reflector().get<string[]>(ROLES_KEY, BenchWorkController.prototype.listBenchWork);

    expect(roles).toEqual(['admin', 'operator', 'packer', 'viewer']);
  });

  it('should project the list field by field', async () => {
    const dto = await controllerFor(view()).listBenchWork({ id: 'viewer-1', username: 'viewer', role: 'packer' });

    expect(dto.works).toHaveLength(1);
    expect(dto.works[0].orderReference).toBe('OL-4471');
    expect(dto.executorName).toBe('Warehouse packing');
    expect(dto.total).toBe(1);
  });

  it('should pass the sales space on, so the list is narrowed before it is capped (#4667)', async () => {
    const listBenchWork = jest.fn().mockResolvedValue(view());
    const controller = new BenchWorkController({ listBenchWork } as unknown as IBenchWorkService);
    await controller.listBenchWork({ id: 'a-1', username: 'admin', role: 'admin' }, { salesSpaceId: 's-1' });

    expect(listBenchWork).toHaveBeenCalledWith('a-1', expect.any(Boolean), 's-1');
  });

  it('should send an EXPLICIT null reason when routing is ready', async () => {
    // Never an omitted key: `#939` records that an absent optional arrives as
    // `undefined` and drops the surrounding section at the boundary schema.
    const dto = await controllerFor(view()).listBenchWork({ id: 'viewer-1', username: 'viewer', role: 'packer' });

    expect(dto.routing).toEqual({ ready: true, reason: null });
  });

  it('should carry the reason when routing is not ready', async () => {
    const dto = await controllerFor(
      view({
        works: [],
        executorName: null,
        routing: { ready: false, reason: 'no-packing-connection' },
        total: 0,
      })
    ).listBenchWork({ id: 'viewer-1', username: 'viewer', role: 'packer' });

    expect(dto.routing).toEqual({ ready: false, reason: 'no-packing-connection' });
  });

  describe('supervises (#3340, ADR-071)', () => {
    function benchWith(): { controller: BenchWorkController; listBenchWork: jest.Mock } {
      const listBenchWork = jest.fn().mockResolvedValue(view());
      const bench: IBenchWorkService = {
        listBenchWork,
        claimNext: jest.fn(),
        listPackedToday: jest.fn(),
        getMetrics: jest.fn(),
      };
      return { controller: new BenchWorkController(bench), listBenchWork };
    }

    it('resolves `supervises: false` from a permission, not from the role name, for packer', async () => {
      const { controller, listBenchWork } = benchWith();

      await controller.listBenchWork({ id: 'p-1', username: 'anna', role: 'packer' });

      expect(listBenchWork).toHaveBeenCalledWith('p-1', false, undefined);
    });

    it('resolves `supervises: true` for operator', async () => {
      const { controller, listBenchWork } = benchWith();

      await controller.listBenchWork({ id: 'o-1', username: 'olga', role: 'operator' });

      expect(listBenchWork).toHaveBeenCalledWith('o-1', true, undefined);
    });

    it('resolves `supervises: true` for admin', async () => {
      const { controller, listBenchWork } = benchWith();

      await controller.listBenchWork({ id: 'a-1', username: 'adam', role: 'admin' });

      expect(listBenchWork).toHaveBeenCalledWith('a-1', true, undefined);
    });
  });
});
