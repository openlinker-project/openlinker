/**
 * Shipping Services Response DTO
 *
 * HTTP projection of a connection's shipping-service catalog (#4497), read by
 * the routing-rule service picker.
 *
 * @module apps/api/src/shipping/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import {
  ShippingMethodValues,
  type ShippingMethod,
  type ShippingServiceOption,
} from '@openlinker/core/shipping';

export class ShippingServiceOptionDto implements ShippingServiceOption {
  @ApiProperty({ description: 'Provider-side service id, stored on a routing rule' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true, description: "Kebab-case carrier, e.g. 'dpd'" })
  carrier!: string | null;

  @ApiProperty({ enum: ShippingMethodValues, isArray: true })
  methods!: ShippingMethod[];
}

export class ShippingServicesResponseDto {
  @ApiProperty({ type: [ShippingServiceOptionDto] })
  services!: ShippingServiceOptionDto[];

  static fromDomain(services: ShippingServiceOption[]): ShippingServicesResponseDto {
    const dto = new ShippingServicesResponseDto();
    dto.services = services.map(({ id, name, carrier, methods }) => ({ id, name, carrier, methods }));
    return dto;
  }
}
