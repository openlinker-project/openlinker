/**
 * Fulfillment Step Tick Service (#4371)
 *
 * A thin pass-through over the repository port, so the bench reaches ticks
 * through an `I*Service` and never through the port (the cross-context rule).
 *
 * @module libs/core/src/fulfillment/application/services
 */
import { Inject, Injectable } from '@nestjs/common';

import {
  FulfillmentStepTickRepositoryPort} from '../../domain/ports/fulfillment-step-tick-repository.port';
import type {
  FulfillmentStepTick
} from '../../domain/ports/fulfillment-step-tick-repository.port';
import { FULFILLMENT_STEP_TICK_REPOSITORY_TOKEN } from '../../fulfillment.tokens';
import type { IFulfillmentStepTickService } from './fulfillment-step-tick.service.interface';

@Injectable()
export class FulfillmentStepTickService implements IFulfillmentStepTickService {
  constructor(
    @Inject(FULFILLMENT_STEP_TICK_REPOSITORY_TOKEN)
    private readonly ticks: FulfillmentStepTickRepositoryPort
  ) {}

  tick(input: {
    workId: string;
    workLineId: string;
    stepIndex: number;
    /** The step's current text, stored so a later rewrite of the step un-ticks it. */
    stepText: string;
    userId: string | null;
    at: Date;
  }): Promise<boolean> {
    return this.ticks.tick({
      workId: input.workId,
      workLineId: input.workLineId,
      stepIndex: input.stepIndex,
      tickedAt: input.at,
      tickedByUserId: input.userId,
      stepText: input.stepText,
    });
  }

  listForWork(workId: string): Promise<FulfillmentStepTick[]> {
    return this.ticks.listForWork(workId);
  }

  clearForWork(workId: string): Promise<number> {
    return this.ticks.clearForWork(workId);
  }
}
