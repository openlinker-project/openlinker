import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { isBulkInventoryReader } from '@openlinker/core/inventory';
import { MasterProductNotFoundError } from '@openlinker/core/products';
import { InMemoryCacheAdapter } from '@openlinker/shared/cache/testing';

import {
  CONNECTION_ID,
  TOKEN,
  baseConnection,
  fakeBase,
  type FakeBase,
} from '../../../../__tests__/baselinker-test-data';
import { createBaselinkerInventoryMaster } from '../../../../application/baselinker-adapter.factory';
import { BaselinkerConfigException } from '../../../../domain/exceptions/baselinker-config.exception';
import { BaselinkerNetworkError } from '../../../../domain/exceptions/baselinker-network.error';
import { BaselinkerNotMappedException } from '../../../../domain/exceptions/baselinker-not-mapped.exception';
import type { BaselinkerStockRow } from '../../../../domain/types/baselinker-api.types';
import type { BaselinkerInventoryMasterAdapter } from '../baselinker-inventory-master.adapter';

/** Shaped like the live answer of 2026-12-31: variants nest, their reservations only when non-zero. */
const MUG_STOCK: BaselinkerStockRow = { product_id: 1, stock: { bl_1: 9, bl_2: 3 }, reservations: { bl_1: 2, bl_2: 0 } };
const SHIRT_STOCK: BaselinkerStockRow = {
  product_id: 10,
  stock: { bl_1: 11, bl_2: 2 },
  reservations: { bl_1: 0, bl_2: 0 },
  variants: { '11': { bl_1: 4, bl_2: 2 }, '12': { bl_1: 7, bl_2: 0 } },
  variant_reservations: { '12': { bl_1: 3 } },
};
const CATALOGUE: Record<string, BaselinkerStockRow> = { '1': MUG_STOCK, '10': SHIRT_STOCK };

type Params = Record<string, unknown>;

/** `getInventoryProductsStock` over a catalogue: pages of `pageSize` in id order, or one `filter_id`. */
function stockAnswer(catalogue: Record<string, BaselinkerStockRow>, pageSize = 1000) {
  return (params: Params): unknown => {
    if (params.filter_id !== undefined) {
      const id = String(params.filter_id);
      return { products: id in catalogue ? { [id]: catalogue[id] } : [] };
    }
    const ids = Object.keys(catalogue).sort((a, b) => Number(a) - Number(b));
    const page = Number(params.page ?? 1);
    const slice = ids.slice((page - 1) * pageSize, page * pageSize);
    return { products: slice.length === 0 ? [] : Object.fromEntries(slice.map((id) => [id, catalogue[id]])) };
  };
}

/** Internal ids are `ol_<external id>`; `ol_nomap` has no Base id. */
function mapping(): IdentifierMappingPort {
  return {
    getExternalIds: jest.fn((_type: string, id: string) =>
      Promise.resolve(
        id === 'ol_nomap'
          ? [{ connectionId: 'other', externalId: '1' }]
          : [{ connectionId: CONNECTION_ID, externalId: id.replace('ol_', '') }],
      ),
    ),
    batchGetOrCreateInternalIds: jest.fn((requests: Array<{ externalId: string; connectionId: string }>) =>
      Promise.resolve(new Map(requests.map((r) => [`${r.externalId}:${r.connectionId}`, `ol_${r.externalId}`]))),
    ),
  } as unknown as IdentifierMappingPort;
}

function adapterOver(
  base: FakeBase,
  options: { config?: Record<string, unknown>; cache?: InMemoryCacheAdapter; identifierMapping?: IdentifierMappingPort } = {},
): Promise<BaselinkerInventoryMasterAdapter> {
  const connection = baseConnection();
  return createBaselinkerInventoryMaster(
    { ...connection, config: { ...connection.config, ...options.config } },
    {
      identifierMapping: options.identifierMapping ?? mapping(),
      credentialsResolver: { get: jest.fn().mockResolvedValue({ token: TOKEN }) },
      fetchImpl: base.fetch,
      cache: options.cache,
    },
  );
}

describe('BaselinkerInventoryMasterAdapter', () => {
  describe('listInventory', () => {
    it('should report each variant, less its own reservations, read with one call', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      const rows = await (await adapterOver(base)).listInventory('ol_10');

      expect(rows).toEqual([
        { id: 'ol_stock:11', productId: 'ol_10', variantId: 'ol_11', quantity: 6, reserved: 0, available: 6 },
        { id: 'ol_stock:12', productId: 'ol_10', variantId: 'ol_12', quantity: 7, reserved: 3, available: 4 },
      ]);
      expect(base.paramsOf('getInventoryProductsStock')).toEqual([{ inventory_id: 307, filter_id: 10 }]);
    });

    it('should key a product without variants to its synthetic variant, as the product master does', async () => {
      const identifierMapping = mapping();
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      const rows = await (await adapterOver(base, { identifierMapping })).listInventory('ol_1');

      expect(rows).toEqual([
        {
          id: 'ol_stock:product:1',
          productId: 'ol_1',
          variantId: 'ol_product:1',
          quantity: 12,
          reserved: 2,
          available: 10,
        },
      ]);
      expect(identifierMapping.batchGetOrCreateInternalIds).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            entityType: 'ProductVariant',
            externalId: 'product:1',
            context: expect.objectContaining({ parentInternalId: 'ol_1' }),
          }),
        ]),
      );
    });

    it('should read only the warehouse the connection chose', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      const rows = await (await adapterOver(base, { config: { warehouseId: 'bl_2' } })).listInventory('ol_10');

      expect(rows.map((row) => row.available)).toEqual([2, 0]);
    });

    it('should report a product Base no longer has as deleted at the master', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      await expect((await adapterOver(base)).listInventory('ol_99')).rejects.toBeInstanceOf(
        MasterProductNotFoundError,
      );
    });

    it('should never report a missing mapping as a deletion', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      await expect((await adapterOver(base)).listInventory('ol_nomap')).rejects.toBeInstanceOf(
        BaselinkerNotMappedException,
      );
      expect(base.methods()).toEqual([]);
    });

    it('should fail instead of reporting 0 when the chosen warehouse is not in the catalogue', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      await expect(
        (await adapterOver(base, { config: { warehouseId: 'bl_9' } })).listInventory('ol_10'),
      ).rejects.toBeInstanceOf(BaselinkerConfigException);
    });

    it('should fail instead of reporting 0 when Base states no number', async () => {
      const base = fakeBase({
        getInventoryProductsStock: stockAnswer({ '1': { product_id: 1, stock: [] } }),
      });

      await expect((await adapterOver(base)).listInventory('ol_1')).rejects.toBeInstanceOf(
        BaselinkerNetworkError,
      );
    });
  });

  describe('writes', () => {
    it('should refuse to change stock in Base, with a reason core reads as a refusal', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });
      const adapter = await adapterOver(base);

      const refusal = await adapter
        .adjustInventory({ productId: 'ol_1', quantity: -1, reason: 'order_sale' })
        .catch((error: Error) => error);

      expect(refusal).toBeInstanceOf(Error);
      expect((refusal as Error).name).toMatch(/NotSupported(Exception|Error)?$/);
      expect((refusal as Error).message).toContain('Change the stock in Base');
      await expect(adapter.reserveInventory('ol_1', 1, 'order')).rejects.toThrow('reserveInventory');
      await expect(adapter.releaseInventory('ol_1', 1, 'order')).rejects.toThrow('releaseInventory');
      expect(base.methods()).toEqual([]);
    });
  });

  describe('prefetchInventory', () => {
    it('should be declared by a guard, not by the manifest', async () => {
      expect(isBulkInventoryReader(await adapterOver(fakeBase({})))).toBe(true);
    });

    it('should read pages up to the highest id of the batch, then answer from memory', async () => {
      const catalogue = { '1': MUG_STOCK, '10': SHIRT_STOCK, '20': { ...MUG_STOCK, product_id: 20 } };
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(catalogue, 2) });
      const adapter = await adapterOver(base);

      await adapter.prefetchInventory(['ol_1', 'ol_10']);
      const rows = [...(await adapter.listInventory('ol_1')), ...(await adapter.listInventory('ol_10'))];

      expect(rows).toHaveLength(3);
      expect(base.paramsOf('getInventoryProductsStock')).toEqual([
        { inventory_id: 307, page: 1, filter_sort: 'id ASC' },
      ]);
    });

    it('should stop at an empty page and read a product the pages did not hold on its own', async () => {
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });
      const adapter = await adapterOver(base);

      await adapter.prefetchInventory(['ol_1', 'ol_99']);

      await expect(adapter.listInventory('ol_99')).rejects.toBeInstanceOf(MasterProductNotFoundError);
      expect(base.paramsOf('getInventoryProductsStock')).toEqual([
        { inventory_id: 307, page: 1, filter_sort: 'id ASC' },
        { inventory_id: 307, page: 2, filter_sort: 'id ASC' },
        { inventory_id: 307, filter_id: 99 },
      ]);
    });

    it('should share pages through the host cache between the batches of one sweep', async () => {
      const cache = new InMemoryCacheAdapter();
      const base = fakeBase({ getInventoryProductsStock: stockAnswer(CATALOGUE) });

      await (await adapterOver(base, { cache })).prefetchInventory(['ol_10']);
      const second = await adapterOver(base, { cache });
      await second.prefetchInventory(['ol_1']);
      await second.listInventory('ol_1');

      expect(base.paramsOf('getInventoryProductsStock')).toEqual([
        { inventory_id: 307, page: 1, filter_sort: 'id ASC' },
      ]);
    });

    it('should fall back to reading each product when a page fails', async () => {
      let failed = false;
      const answer = stockAnswer(CATALOGUE);
      const base = fakeBase({
        getInventoryProductsStock: (params: Params) => {
          if (params.page !== undefined && !failed) {
            failed = true;
            return { status: 'ERROR', error_code: 'ERROR_UNKNOWN', error_message: 'boom' };
          }
          return answer(params);
        },
      });
      const adapter = await adapterOver(base);

      await expect(adapter.prefetchInventory(['ol_1'])).resolves.toBeUndefined();
      await expect(adapter.listInventory('ol_1')).resolves.toHaveLength(1);
      expect(base.paramsOf('getInventoryProductsStock').at(-1)).toEqual({ inventory_id: 307, filter_id: 1 });
    });
  });
});
