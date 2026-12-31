/**
 * Base Stock Policy
 *
 * The one rule for turning Base's per-warehouse stock into the units OpenLinker
 * works with, so the stock sync and the opening stock of a new shop product cannot
 * disagree about which warehouse counts.
 *
 * Reservations are taken off the stock. Base does not say whether its stock already
 * excludes them, and subtracting them again can only show fewer units for sale, never
 * more.
 *
 * @module libs/integrations/baselinker/src/domain/policies
 */
import type { BaselinkerMap } from '../types/baselinker-api.types';
import { baselinkerEntries, parseBaselinkerNumber, sumBaselinkerNumbers } from './baselinker-wire.policy';

export interface BaselinkerUnits {
  /** Units in the chosen warehouse, or in all of them. */
  readonly quantity: number;
  /** Units Base has reserved for orders there. */
  readonly reserved: number;
  /** `quantity` less `reserved`, never below 0. */
  readonly available: number;
}

export type BaselinkerUnitsResult =
  | { readonly ok: true; readonly units: BaselinkerUnits }
  /**
   * `no-stock`: the map states no number at all. `warehouse-missing`: it states numbers,
   * but none for the chosen warehouse, so the warehouse is not in the catalogue.
   */
  | { readonly ok: false; readonly reason: 'no-stock' | 'warehouse-missing' };

/**
 * Units of the chosen warehouse (`warehouseId`), or the sum of every warehouse when
 * it is `null`. A reservation map that is absent or does not name the warehouse
 * reserves nothing: Base sends reservations only for a catalogue that has them, and
 * lists a variant's reservations only when it has some.
 */
export function readBaselinkerUnits(
  stock: BaselinkerMap<unknown> | null | undefined,
  reservations: BaselinkerMap<unknown> | null | undefined,
  warehouseId: string | null,
): BaselinkerUnitsResult {
  const units = unitsOf(stock, warehouseId);
  if (units === undefined) {
    return {
      ok: false,
      reason: warehouseId !== null && sumBaselinkerNumbers(stock) !== null ? 'warehouse-missing' : 'no-stock',
    };
  }
  const quantity = Math.max(0, Math.floor(units));
  const reserved = Math.max(0, Math.ceil(unitsOf(reservations, warehouseId) ?? 0));
  return { ok: true, units: { quantity, reserved, available: Math.max(0, quantity - reserved) } };
}

function unitsOf(map: BaselinkerMap<unknown> | null | undefined, warehouseId: string | null): number | undefined {
  if (warehouseId === null) {
    return sumBaselinkerNumbers(map) ?? undefined;
  }
  const entry = baselinkerEntries(map).find(([id]) => id === warehouseId);
  return entry === undefined ? undefined : parseBaselinkerNumber(entry[1]);
}
