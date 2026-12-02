/**
 * Fulfillment Step Tick Repository Port (#4371)
 *
 * @module libs/core/src/fulfillment/domain/ports
 */
export interface FulfillmentStepTick {
  readonly workId: string;
  readonly workLineId: string;
  readonly stepIndex: number;
  readonly tickedAt: Date;
  readonly tickedByUserId: string | null;
  /**
   * The text of the step when it was ticked. Steps are read live from the
   * product, so a tick counts for the step at `stepIndex` only while this still
   * equals that step's text. `null` (a tick from before the column) never counts.
   */
  readonly stepText: string | null;
}

export interface FulfillmentStepTickRepositoryPort {
  /**
   * Idempotent: `true` when this call recorded the tick, `false` when the same
   * step text was already ticked at this index. A tick at an index whose step text
   * changed replaces the stale one.
   */
  tick(tick: FulfillmentStepTick): Promise<boolean>;
  listForWork(workId: string): Promise<FulfillmentStepTick[]>;
  /** Forget every tick of a work (a reopen resets them); answers how many were removed. */
  clearForWork(workId: string): Promise<number>;
}
