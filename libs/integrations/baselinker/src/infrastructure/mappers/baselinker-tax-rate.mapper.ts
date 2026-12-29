/**
 * Base Tax Rate Mapper
 *
 * Base's `tax_rate` is a percent, or a negative marker for an exemption:
 * `-1` is `zw`, `-0.02` is `np`, `-0.03` is `oo`. Anything else is reported as
 * unreadable, never as a zero rate (ADR-063).
 *
 * @module libs/integrations/baselinker/src/infrastructure/mappers
 */
import type { TaxRateResolution } from '@openlinker/core/products';

import { parseBaselinkerNumber } from '../../domain/policies/baselinker-wire.policy';

/** Keyed by hundredths, so a float such as `-0.02` compares exactly. */
const EXEMPTION_BY_HUNDREDTHS: ReadonlyMap<number, string> = new Map([
  [-100, 'zw'],
  [-2, 'np'],
  [-3, 'oo'],
]);

export function mapBaselinkerTaxRate(raw: unknown): TaxRateResolution {
  const value = parseBaselinkerNumber(raw);
  if (value === undefined) {
    return { kind: 'unknown', reason: 'unreadable', detail: 'Base sent no tax rate' };
  }
  const code =
    value >= 0 && value <= 100
      ? String(value)
      : EXEMPTION_BY_HUNDREDTHS.get(Math.round(value * 100));
  return code === undefined
    ? { kind: 'unknown', reason: 'unreadable', detail: `Base tax rate ${value} is not a known code` }
    : { kind: 'resolved', code, countryIso2: null };
}
