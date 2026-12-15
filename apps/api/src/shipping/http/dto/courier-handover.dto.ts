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
  type HandoverProtocolIssue,
  type CourierHandover,
  type CourierHandoverResult,
  type HandoverShipmentOutcome,
} from '@openlinker/core/shipping';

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

  @ApiPropertyOptional({ description: 'Inclusive lower bound on createdAt (ISO-8601). Default: last 24 hours.' })
  @IsOptional()
  @IsDateString()
  since?: string;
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

  static fromDomain(handover: CourierHandover): CourierHandoverResponseDto {
    return {
      id: handover.id,
      connectionId: handover.connectionId,
      shipmentIds: [...handover.shipmentIds],
      hasProtocol: handover.hasProtocol,
      protocolContentType: handover.protocolContentType,
      protocolIssue: handover.protocolIssue,
      protocolIssueMessage: handover.protocolIssueMessage,
      createdAt: handover.createdAt.toISOString(),
    };
  }
}

export class HandoverShipmentResultDto {
  @ApiProperty() shipmentId!: string;
  @ApiProperty({ enum: HandoverShipmentOutcomeValues }) outcome!: HandoverShipmentOutcome;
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
