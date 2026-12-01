/**
 * Bench Scan Service (#4340, ADR-088 D11)
 *
 * Tells the bench what a code it could not match to an order or to a line of the open parcel IS:
 * a shipment's tracking number, a catalogue product, or neither. A waybill never opens a parcel
 * (it names a shipment, not a packing task), but "that is a tracking number" is a different, more
 * useful answer than "not recognised"; and naming the wrong product lets the packer see what is in
 * their hand instead of reading a barcode.
 *
 * Exact match against `shipments.trackingNumber` through the shipping query service and against
 * variant SKU / EAN / GTIN through the products service, so no repository port is reached across
 * contexts. Reports the kind and, for a product, its name only - never the shipment, its order, its
 * carrier or any stock - because the caller may be a packer, who is not granted those registers.
 *
 * @module apps/api/src/bench/application/services
 * @implements {IBenchScanService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { PRODUCTS_SERVICE_TOKEN, type IProductsService } from '@openlinker/core/products';
import { SHIPMENT_QUERY_SERVICE_TOKEN, type IShipmentQueryService } from '@openlinker/core/shipping';

import type { IBenchScanService } from '../interfaces/bench-scan.service.interface';
import type { BenchScanClassification } from '../types/bench-scan.types';

/** A tracking number is short; anything longer cannot be one and is not worth a query. */
const MAX_CODE_LENGTH = 128;
/** The variant search is a substring match; an exact code only needs the first few candidates. */
const PRODUCT_CANDIDATES = 10;

const UNKNOWN: BenchScanClassification = { kind: 'unknown', productName: null };

@Injectable()
export class BenchScanService implements IBenchScanService {
  constructor(
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN) private readonly shipments: IShipmentQueryService,
    @Inject(PRODUCTS_SERVICE_TOKEN) private readonly products: IProductsService
  ) {}

  async classifyCode(code: string): Promise<BenchScanClassification> {
    const trimmed = code.trim();
    if (trimmed === '' || trimmed.length > MAX_CODE_LENGTH) return UNKNOWN;

    const page = await this.shipments.list({ trackingNumber: trimmed }, { limit: 1, offset: 0 });
    if (page.items.length > 0) return { kind: 'waybill', productName: null };

    const candidates = await this.products.listVariantRows(
      { search: trimmed },
      { limit: PRODUCT_CANDIDATES, offset: 0 }
    );
    const wanted = trimmed.toUpperCase();
    const variant = candidates.find((candidate) =>
      [candidate.sku, candidate.ean, candidate.gtin].some(
        (value) => typeof value === 'string' && value.toUpperCase() === wanted
      )
    );
    if (variant === undefined) return UNKNOWN;
    const [product] = await this.products.getProductsByIds([variant.productId]);
    return { kind: 'product', productName: product?.name ?? null };
  }
}
