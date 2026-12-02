/**
 * Fulfillment Step Tick Service Interface (#4371)
 *
 * @module libs/core/src/fulfillment/application/services
 */
import type { FulfillmentStepTick } from '../../domain/ports/fulfillment-step-tick-repository.port';

export interface IFulfillmentStepTickService {
  /** Idempotent. `true` when this call recorded the tick. */
  tick(input: {
    workId: string;
    workLineId: string;
    stepIndex: number;
    /** The step's current text, stored so a later rewrite of the step un-ticks it. */
    stepText: string;
    userId: string | null;
    at: Date;
  }): Promise<boolean>;
  listForWork(workId: string): Promise<FulfillmentStepTick[]>;
  /** A reopen resets every tick of the parcel. */
  clearForWork(workId: string): Promise<number>;
}
