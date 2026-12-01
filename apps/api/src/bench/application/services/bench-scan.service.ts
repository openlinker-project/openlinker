/**
 * Bench Scan Service (#4340, ADR-088 D11)
 *
 * Tells the bench whether a code it could not match to an order is a shipment's
 * tracking number. A waybill never opens a parcel (it names a shipment, not a
 * packing task), but "that is a tracking number" is a different, more useful
 * answer than "not recognised".
 *
 * Exact match against `shipments.trackingNumber` through the shipping query
 * service, so no repository port is reached across contexts. Reports a boolean
 * outcome only - never the shipment, its order or its carrier - because the
 * caller may be a packer, who is not granted the order register.
 *
 * @module apps/api/src/bench/application/services
 * @implements {IBenchScanService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { SHIPMENT_QUERY_SERVICE_TOKEN, type IShipmentQueryService } from '@openlinker/core/shipping';

import type { IBenchScanService } from '../interfaces/bench-scan.service.interface';
import type { BenchScanKind } from '../types/bench-scan.types';

/** A tracking number is short; anything longer cannot be one and is not worth a query. */
const MAX_CODE_LENGTH = 128;

@Injectable()
export class BenchScanService implements IBenchScanService {
  constructor(
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN) private readonly shipments: IShipmentQueryService
  ) {}

  async classifyCode(code: string): Promise<BenchScanKind> {
    const trimmed = code.trim();
    if (trimmed === '' || trimmed.length > MAX_CODE_LENGTH) return 'unknown';
    const page = await this.shipments.list({ trackingNumber: trimmed }, { limit: 1, offset: 0 });
    return page.items.length > 0 ? 'waybill' : 'unknown';
  }
}
