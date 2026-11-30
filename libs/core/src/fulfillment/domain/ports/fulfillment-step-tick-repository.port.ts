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
}

export interface FulfillmentStepTickRepositoryPort {
  /** Idempotent: `true` when this call recorded the tick, `false` when it already existed. */
  tick(tick: FulfillmentStepTick): Promise<boolean>;
  listForWork(workId: string): Promise<FulfillmentStepTick[]>;
  /** Forget every tick of a work (a reopen resets them); answers how many were removed. */
  clearForWork(workId: string): Promise<number>;
}
