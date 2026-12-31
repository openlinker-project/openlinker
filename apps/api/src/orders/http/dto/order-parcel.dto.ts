/**
 * Order Parcel DTO (#4662)
 *
 * The outbound shipment that speaks for the order's status.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { ShipmentStatusValues, type ShipmentStatus } from '@openlinker/core/shipping';

export class OrderParcelDto {
  @ApiProperty() shipmentId!: string;

  @ApiProperty({ enum: ShipmentStatusValues }) status!: ShipmentStatus;

  @ApiProperty({ nullable: true, type: String }) providerCode!: string | null;

  @ApiProperty({ nullable: true, type: String }) trackingNumber!: string | null;

  @ApiProperty({ nullable: true, type: String }) carrier!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  dispatchedAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Until when the sales channel promised the delivery. Null when it did not say.',
  })
  deliverBy!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The carrier's own words. Null for a caller without `shipments:write`.",
  })
  errorMessage!: string | null;
}
