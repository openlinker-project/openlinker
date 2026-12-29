/**
 * Bench scan service (#4340, ADR-088 D11)
 */
import type { IProductsService } from '@openlinker/core/products';
import type { IShipmentQueryService } from '@openlinker/core/shipping';

import { BenchScanService } from '../services/bench-scan.service';

interface Setup {
  shipmentItems?: readonly unknown[];
  variants?: readonly unknown[];
  products?: readonly unknown[];
}

function serviceFor(setup: Setup = {}): {
  service: BenchScanService;
  list: jest.Mock;
  listVariantRows: jest.Mock;
  getProductsByIds: jest.Mock;
} {
  const items = setup.shipmentItems ?? [];
  const list = jest.fn().mockResolvedValue({ items, total: items.length });
  const listVariantRows = jest.fn().mockResolvedValue(setup.variants ?? []);
  const getProductsByIds = jest.fn().mockResolvedValue(setup.products ?? []);
  const shipments = { list } as unknown as IShipmentQueryService;
  const products = { listVariantRows, getProductsByIds } as unknown as IProductsService;
  return { service: new BenchScanService(shipments, products), list, listVariantRows, getProductsByIds };
}

describe('BenchScanService', () => {
  it('should answer waybill when a shipment carries exactly that tracking number', async () => {
    const { service, list, listVariantRows } = serviceFor({ shipmentItems: [{ id: 's1' }] });

    await expect(service.classifyCode(' 602222096600153029618129 ')).resolves.toEqual({
      kind: 'waybill',
      productName: null,
    });
    expect(list).toHaveBeenCalledWith(
      { trackingNumber: '602222096600153029618129' },
      { limit: 1, offset: 0 }
    );
    expect(listVariantRows).not.toHaveBeenCalled();
  });

  it('should answer product with the catalogue name when a variant barcode matches exactly', async () => {
    const { service, listVariantRows, getProductsByIds } = serviceFor({
      variants: [
        { productId: 'p-other', sku: 'HDMI-2M-X', ean: '5907700112233999', gtin: null },
        { productId: 'p-hdmi', sku: 'HDMI-2M', ean: '5907700112233', gtin: null },
      ],
      products: [{ id: 'p-hdmi', name: 'Kabel HDMI 2 m' }],
    });

    await expect(service.classifyCode('5907700112233')).resolves.toEqual({
      kind: 'product',
      productName: 'Kabel HDMI 2 m',
    });
    expect(listVariantRows).toHaveBeenCalledWith({ search: '5907700112233' }, { limit: 10, offset: 0 });
    expect(getProductsByIds).toHaveBeenCalledWith(['p-hdmi']);
  });

  it('should match a SKU case-insensitively and a GTIN', async () => {
    const bySku = serviceFor({
      variants: [{ productId: 'p1', sku: 'HDMI-2M', ean: null, gtin: null }],
      products: [{ id: 'p1', name: 'Kabel HDMI 2 m' }],
    });
    const byGtin = serviceFor({
      variants: [{ productId: 'p2', sku: 'X', ean: null, gtin: '04012345678901' }],
      products: [{ id: 'p2', name: 'Zasilacz' }],
    });

    await expect(bySku.service.classifyCode('hdmi-2m')).resolves.toMatchObject({ kind: 'product' });
    await expect(byGtin.service.classifyCode('04012345678901')).resolves.toEqual({
      kind: 'product',
      productName: 'Zasilacz',
    });
  });

  it('should answer product with no name when the catalogue holds none for it', async () => {
    const { service } = serviceFor({
      variants: [{ productId: 'p1', sku: 'S', ean: '5907700112233', gtin: null }],
      products: [],
    });

    await expect(service.classifyCode('5907700112233')).resolves.toEqual({
      kind: 'product',
      productName: null,
    });
  });

  it('should answer unknown when the search only finds a longer code that contains the scan', async () => {
    const { service, getProductsByIds } = serviceFor({
      variants: [{ productId: 'p1', sku: 'S', ean: '59077001122339', gtin: null }],
    });

    await expect(service.classifyCode('5907700112233')).resolves.toEqual({
      kind: 'unknown',
      productName: null,
    });
    expect(getProductsByIds).not.toHaveBeenCalled();
  });

  it('should answer unknown when nothing carries the code', async () => {
    const { service } = serviceFor();

    await expect(service.classifyCode('5901234567890')).resolves.toEqual({
      kind: 'unknown',
      productName: null,
    });
  });

  it('should answer unknown without a query when the code is blank or absurdly long', async () => {
    const { service, list, listVariantRows } = serviceFor({ shipmentItems: [{ id: 's1' }] });

    await expect(service.classifyCode('   ')).resolves.toMatchObject({ kind: 'unknown' });
    await expect(service.classifyCode('9'.repeat(200))).resolves.toMatchObject({ kind: 'unknown' });
    expect(list).not.toHaveBeenCalled();
    expect(listVariantRows).not.toHaveBeenCalled();
  });
});
