/**
 * Send-to-packing DTOs (#4463)
 *
 * One row shape for the single-order action and the bulk one, so the frontend
 * reads a single outcome vocabulary whichever way the operator asked.
 *
 * @module apps/api/src/orders/http/dto
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import type { SendOrderToPackingOutcome as SendOrderToPackingServiceOutcome } from '../../application/interfaces/send-order-to-packing.service.interface';

export const SendOrderToPackingOutcomeValues = [
  'routed',
  'already-routed',
  'held',
  'skipped',
  'refused',
  'not-found',
  'failed',
] as const;

export type SendOrderToPackingOutcome = (typeof SendOrderToPackingOutcomeValues)[number];

export class SendOrderToPackingRequestDto {
  @ApiPropertyOptional({
    description:
      'The operator will not pack this order in the shop that already has it. Lifts only the ' +
      '`mirrored-before-routing` skip; every other skip and refusal still applies.',
  })
  @IsOptional()
  @IsBoolean()
  takeOverFromShop?: boolean;
}

export class SendOrderToPackingResultDto {
  @ApiProperty() orderId!: string;

  @ApiProperty({
    enum: SendOrderToPackingOutcomeValues,
    description:
      '`routed`: work created and offered to its holder. `already-routed`: the order already has ' +
      'non-cancelled work, nothing changed. `held`: routing ran and holds the order (`reason` is the ' +
      'fulfilment block, e.g. `routing-refused` when a line has no stock). `skipped`: OpenLinker ' +
      'deliberately leaves the order on today\'s path (`reason` is the routing skip reason). ' +
      '`refused`: not attempted (`reason`: order-cancelled, order-shipped, order-not-ready, order-in-fraud-review, ' +
      'no-router, routing-unknown).',
  })
  outcome!: SendOrderToPackingOutcome;

  @ApiPropertyOptional({ description: 'Machine reason for `held`, `skipped` and `refused`.' })
  reason?: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The fulfilment block detail for `held`, e.g. the router\'s unfulfillable reasons.',
  })
  detail?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Created fulfilment work ids, for `routed`.' })
  workIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Names of the locations the work went to, for `routed`; empty when none could be read.',
  })
  locationNames?: string[];
}

/**
 * Max order ids per bulk send-to-packing request. Lower than the other bulk
 * actions' 100: each order takes a lock, a router call and several writes, all
 * inside the request, so a large batch could outlive a proxy timeout while the
 * server keeps routing. The client splits a larger selection into batches.
 */
export const SEND_TO_PACKING_BULK_MAX = 25;

export class BulkSendOrdersToPackingRequestDto {
  @ApiProperty({
    description: 'Internal order ids. Repeated ids are collapsed to one outcome.',
    type: [String],
    maxItems: SEND_TO_PACKING_BULK_MAX,
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(SEND_TO_PACKING_BULK_MAX)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  orderIds!: string[];

  @ApiPropertyOptional({
    description:
      'Take over every selected order its shop already has: lifts only the ' +
      '`mirrored-before-routing` skip, for the whole batch.',
  })
  @IsOptional()
  @IsBoolean()
  takeOverFromShop?: boolean;
}

export class BulkSendOrdersToPackingResponseDto {
  @ApiProperty() total!: number;
  @ApiProperty() routed!: number;
  @ApiProperty() alreadyRouted!: number;
  @ApiProperty() held!: number;
  @ApiProperty() skipped!: number;
  @ApiProperty() refused!: number;
  @ApiProperty() notFound!: number;
  @ApiProperty() failed!: number;
  @ApiProperty({ type: [SendOrderToPackingResultDto] }) results!: SendOrderToPackingResultDto[];
}

export function toSendOrderToPackingResultDto(
  orderId: string,
  result: SendOrderToPackingServiceOutcome
): SendOrderToPackingResultDto {
  switch (result.status) {
    case 'routed':
      return {
        orderId,
        outcome: 'routed',
        workIds: [...result.workIds],
        locationNames: [...result.locationNames],
      };
    case 'already-routed':
      return { orderId, outcome: 'already-routed' };
    case 'held':
      return { orderId, outcome: 'held', reason: result.block.reason, detail: result.block.detail };
    case 'skipped':
      return { orderId, outcome: 'skipped', reason: result.reason };
    case 'refused':
      return { orderId, outcome: 'refused', reason: result.reason };
    case 'order-not-found':
      return { orderId, outcome: 'not-found' };
    default: {
      const unreachable: never = result;
      throw new Error(`Unrecognised send-to-packing result: ${JSON.stringify(unreachable)}`);
    }
  }
}
