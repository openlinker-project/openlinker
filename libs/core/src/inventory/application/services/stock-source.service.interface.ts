/**
 * Stock Source Service interface (#4775)
 *
 * Answers which variants have no stock source at all: no inventory position
 * (live or stale) and no active `InventoryMaster` connection that claims the
 * variant's product. For such a variant the availability read zero-fills a
 * `0`, but that `0` is not a known zero - nobody ever reported stock for it.
 * Writing it to a channel would take a live offer off sale on the strength of
 * no information, so the write paths ask this first.
 *
 * A bundle (#3931) has no positions of its own; it has no stock source when
 * ANY of its components has none, because its availability is the minimum
 * over components.
 *
 * @module libs/core/src/inventory/application/services
 */
export interface IStockSourceService {
  /**
   * The subset of `variantIds` that has no stock source. Fails SAFE towards
   * today's behaviour: when a read it needs fails, the variant is treated as
   * having a source (its `0` stays a known zero) and a warning is logged.
   */
  findVariantsWithoutStockSource(variantIds: readonly string[]): Promise<ReadonlySet<string>>;
}
