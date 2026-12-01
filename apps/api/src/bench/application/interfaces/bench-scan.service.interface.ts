/**
 * Bench scan classification contract (#4340, ADR-088 D11)
 *
 * @module apps/api/src/bench/application/interfaces
 */
import type { BenchScanKind } from '../types/bench-scan.types';

export const BENCH_SCAN_SERVICE_TOKEN = Symbol('IBenchScanService');

export interface IBenchScanService {
  /**
   * Say what an unrecognised scan IS. Only called once the browser failed to
   * match the code to an order reference, so the answer is never "an order".
   *
   * An exact match on a shipment's tracking number is `waybill`; anything else
   * is `unknown`. Never a guess from the code's length or prefix: carriers
   * share lengths with order references, and a wrong "that is a tracking
   * number" would send the packer away from a real parcel.
   */
  classifyCode(code: string): Promise<BenchScanKind>;
}
