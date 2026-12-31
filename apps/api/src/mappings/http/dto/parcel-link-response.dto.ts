/**
 * Parcel Link Response DTO
 *
 * Whether the labels of each shipping connection link to an order of one
 * order source (#4739). The routing-rule editor and the label form both read
 * it, so they warn about the same carriers that the routing API refuses.
 * Codes only: the frontend owns the words.
 *
 * @module apps/api/src/mappings/http/dto
 */

import { ApiProperty } from '@nestjs/swagger';
import {
  ParcelLinkVerdictValues,
  type ParcelLinkAssessment,
  type ParcelLinkCarrier,
  type ParcelLinkVerdict,
} from '@openlinker/core/mappings';

export class ParcelLinkCarrierResponseDto {
  @ApiProperty()
  connectionId!: string;

  @ApiProperty({
    enum: ParcelLinkVerdictValues,
    description:
      '`links`: the channel shows the parcel. `may-not-link`: a broker, so the parcel may not ' +
      'appear. `does-not-link`: another carrier, so the parcel will not appear.',
  })
  verdict!: ParcelLinkVerdict;

  static fromDomain(carrier: ParcelLinkCarrier): ParcelLinkCarrierResponseDto {
    const dto = new ParcelLinkCarrierResponseDto();
    dto.connectionId = carrier.connectionId;
    dto.verdict = carrier.verdict;
    return dto;
  }
}

export class ParcelLinkResponseDto {
  @ApiProperty({
    description:
      '`true` when the source finds the parcel by itself from the label. `false` means no ' +
      'warning applies, also when the declaration cannot be read.',
  })
  linksParcelsByItself!: boolean;

  @ApiProperty({
    type: [String],
    description:
      'Source delivery methods that only a linking carrier delivers. A new routing rule that ' +
      'sends one to a `does-not-link` carrier is refused.',
  })
  carrierOnlyDeliveryMethods!: string[];

  @ApiProperty({ type: [ParcelLinkCarrierResponseDto] })
  carriers!: ParcelLinkCarrierResponseDto[];

  static fromDomain(assessment: ParcelLinkAssessment): ParcelLinkResponseDto {
    const dto = new ParcelLinkResponseDto();
    dto.linksParcelsByItself = assessment.linksParcelsByItself;
    dto.carrierOnlyDeliveryMethods = [...assessment.carrierOnlyDeliveryMethods];
    dto.carriers = assessment.carriers.map((carrier) => ParcelLinkCarrierResponseDto.fromDomain(carrier));
    return dto;
  }
}
