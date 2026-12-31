/**
 * Courier Handover DTOs (#831)
 *
 * Request and response shapes for `POST /courier-handovers` and its reads.
 *
 * @module apps/api/src/shipping/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import {
  HandoverProtocolIssueValues,
  HandoverShipmentOutcomeValues,
  HandoverSourceValues,
  type HandoverProtocolIssue,
  type HandoverSource,
  type CourierHandover,
  type CourierHandoverResult,
  type HandoverParcel,
  type HandoverShipmentOutcome,
} from '@openlinker/core/shipping';
import { DoNotSendReasonValues, type DoNotSendReason } from '@openlinker/core/orders';
import type { OrderSummary } from '@openlinker/core/orders';

import { OrderSummaryProjectionDto } from '../../../orders/http/dto/order-summary-projection.dto';

/** The widest window one list call may ask for. */
export const COURIER_HANDOVER_MAX_RANGE_DAYS = 31;

/** One end-of-day pickup. Allegro documents no protocol cap; InPost allows 100. */
export const COURIER_HANDOVER_MAX_ITEMS = 100;

export class CreateCourierHandoverDto {
  @ApiProperty({ description: 'Carrier account (connection id) the parcels were sent from.' })
  @IsUUID()
  connectionId!: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: COURIER_HANDOVER_MAX_ITEMS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURIER_HANDOVER_MAX_ITEMS)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  shipmentIds!: string[];
}

export class ListCourierHandoversQueryDto {
  @ApiProperty()
  @IsUUID()
  connectionId!: string;

  @ApiPropertyOptional({
    description: 'Inclusive lower bound on createdAt (ISO-8601). Default: 24 hours before `until`, or before now.',
  })
  @IsOptional()
  @IsDateString()
  since?: string;

  @ApiPropertyOptional({
    description: `Exclusive upper bound on createdAt (ISO-8601). Must be after \`since\`, at most ${COURIER_HANDOVER_MAX_RANGE_DAYS} days later.`,
  })
  @IsOptional()
  @IsDateString()
  until?: string;
}

/** One parcel on a listed handover. */
export class HandoverParcelResponseDto {
  @ApiProperty() shipmentId!: string;
  @ApiProperty({ type: String, nullable: true }) trackingNumber!: string | null;
  @ApiProperty() orderId!: string;
  @ApiPropertyOptional({
    type: OrderSummaryProjectionDto,
    nullable: true,
    description: "The parcel's order: number, first product and how many lines (#1995 projection).",
  })
  orderSummary?: OrderSummaryProjectionDto | null;
}

export class HandoverProtocolPartDto {
  @ApiProperty({ description: 'Pass as ?part= to download this part.' }) part!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What tells the parts apart, e.g. the label day DHL issued it for; null for a single protocol.',
  })
  label!: string | null;
}

export class CourierHandoverResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() connectionId!: string;
  @ApiProperty({ type: [String] }) shipmentIds!: string[];
  @ApiProperty({ description: 'False when the carrier issues no protocol.' }) hasProtocol!: boolean;
  @ApiProperty({ type: String, nullable: true }) protocolContentType!: string | null;
  @ApiProperty({
    enum: HandoverProtocolIssueValues,
    nullable: true,
    description:
      'Why there is no protocol although the carrier issues them: later = not yet (fetch again), failed = refused. ' +
      'The parcels are handed over either way.',
  })
  protocolIssue!: HandoverProtocolIssue | null;
  @ApiProperty({ type: String, nullable: true, description: "The carrier's own words when protocolIssue is set." })
  protocolIssueMessage!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({
    enum: HandoverSourceValues,
    description:
      'operator = handed over at the desk; carrier = the carrier reported the pickup itself (no protocol, nobody clicked).',
  })
  source!: HandoverSource;
  @ApiProperty({
    type: [HandoverProtocolPartDto],
    description: 'The stored protocol parts, in order: one for most carriers, one per label day for DHL.',
  })
  protocols!: HandoverProtocolPartDto[];
  @ApiPropertyOptional({
    type: [HandoverParcelResponseDto],
    description: 'Each parcel with its waybill and order. Present on the list only.',
  })
  parcels?: HandoverParcelResponseDto[];

  static fromDomain(
    handover: CourierHandover,
    parcels?: readonly HandoverParcel[],
    orderSummaries?: ReadonlyMap<string, OrderSummary | null>,
  ): CourierHandoverResponseDto {
    return {
      id: handover.id,
      connectionId: handover.connectionId,
      shipmentIds: [...handover.shipmentIds],
      hasProtocol: handover.hasProtocol,
      protocolContentType: handover.protocolContentType,
      protocolIssue: handover.protocolIssue,
      protocolIssueMessage: handover.protocolIssueMessage,
      createdAt: handover.createdAt.toISOString(),
      source: handover.source,
      protocols: handover.protocolParts.map((p) => ({ part: p.part, label: p.label })),
      ...(parcels
        ? {
            parcels: parcels.map((parcel) => {
              const summary = orderSummaries?.get(parcel.orderId) ?? null;
              return {
                ...parcel,
                ...(orderSummaries ? { orderSummary: summary ? OrderSummaryProjectionDto.fromSummary(summary) : null } : {}),
              };
            }),
          }
        : {}),
    };
  }
}

export class HandoverShipmentResultDto {
  @ApiProperty() shipmentId!: string;
  @ApiProperty({ enum: HandoverShipmentOutcomeValues }) outcome!: HandoverShipmentOutcome;
  @ApiPropertyOptional({
    enum: DoNotSendReasonValues,
    description: 'Why the parcel must stay. With `do-not-send` only (#4664).',
  })
  doNotSend?: DoNotSendReason;
  @ApiProperty({ description: 'A notice to the sales channels waiting for the handover was queued.' })
  relayQueued!: boolean;
}

export class CourierHandoverResultResponseDto {
  @ApiProperty({ type: CourierHandoverResponseDto, nullable: true })
  handover!: CourierHandoverResponseDto | null;

  @ApiProperty({ type: [HandoverShipmentResultDto] })
  shipments!: HandoverShipmentResultDto[];

  static fromResult(result: CourierHandoverResult): CourierHandoverResultResponseDto {
    return {
      handover: result.handover ? CourierHandoverResponseDto.fromDomain(result.handover) : null,
      shipments: result.shipments.map((s) => ({ ...s })),
    };
  }
}
