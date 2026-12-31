/**
 * Bench scan classification contract (#4340, ADR-088 D11)
 *
 * @module apps/api/src/bench/application/interfaces
 */
import type { BenchScanClassification } from '../types/bench-scan.types';

export const BENCH_SCAN_SERVICE_TOKEN = Symbol('IBenchScanService');

export interface IBenchScanService {
  /**
   * Say what an unrecognised scan IS. Only called once the browser failed to
   * match the code to an order reference or to a line of the open parcel, so
   * the answer is never "an order" and a `product` is never one this parcel waits for.
   *
   * An exact match on a shipment's tracking number is `waybill`; an exact match on a
   * variant's SKU, EAN or GTIN is `product` and carries the catalogue's name for it;
   * anything else is `unknown`. Never a guess from the code's length or prefix: carriers
   * share lengths with order references, and a wrong "that is a tracking number" would
   * send the packer away from a real parcel.
   *
   * The one exception (#4667): for a packer given only some sales spaces, the number of
   * an order they may not pack is `other-sales-space`, because their list leaves it out.
   */
  classifyCode(code: string, viewerId: string): Promise<BenchScanClassification>;
}
