/**
 * Receive view DTOs (#4624 E3)
 *
 * What the bench needs to open one returned parcel: who sent it, through which
 * channel, what they wrote, and each line with the picture, barcode and counts
 * a packer checks against what is in the box.
 *
 * @module apps/api/src/returns/dto
 */
import { ApiProperty } from '@nestjs/swagger';

export class ReturnReceiveComponentDto {
  @ApiProperty() variantId!: string;
  @ApiProperty({ nullable: true }) name!: string | null;
  @ApiProperty({ nullable: true }) sku!: string | null;
  @ApiProperty({ nullable: true }) ean!: string | null;
  @ApiProperty({ nullable: true }) imageUrl!: string | null;
  @ApiProperty({ description: 'Units of this component in one unit of the bundle.' })
  perUnit!: number;
}

export class ReturnReceiveLineDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true })
  name!: string | null;

  @ApiProperty({ nullable: true })
  sku!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The catalogue variant barcode, when the line resolves to one.',
  })
  ean!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'API image path (`/products/:id/images/0`), or null when the product has no picture.',
  })
  imageUrl!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Units of this product on the order, when the line resolves to one.',
  })
  quantityOrdered!: number | null;

  @ApiProperty({
    nullable: true,
    description:
      'Gross unit price the buyer paid, for the operator refund screen. Null when the order ' +
      'states only net prices, and always null for a packer: the bench shows no prices.',
  })
  unitPriceGross!: number | null;

  @ApiProperty() quantityAdvised!: number;
  @ApiProperty() quantityReceived!: number;
  @ApiProperty() quantityRestocked!: number;
  @ApiProperty() quantityScrapped!: number;
  @ApiProperty() quantitySetAside!: number;

  @ApiProperty({ nullable: true, enum: ['new', 'opened', 'used', 'damaged'] })
  condition!: string | null;

  @ApiProperty({ nullable: true, enum: ['repair', 'hold', 'send_back'] })
  setAsideReason!: string | null;

  @ApiProperty()
  custodyState!: string;

  @ApiProperty({
    type: [String],
    description: 'Serial numbers the channel reported for this line.',
  })
  serialNumbers!: string[];

  @ApiProperty({
    nullable: true,
    description:
      'The connection a restock of this line lands in; null on the queue, or when none resolves.',
  })
  restockTo!: string | null;

  @ApiProperty({
    description:
      'The restock target is the channel the return came from, and it can restock a return itself.',
  })
  sourceRestocksOnReturn!: boolean;

  @ApiProperty({
    type: [ReturnReceiveComponentDto],
    description: 'The components when the line is a bundle, checked one by one; empty otherwise.',
  })
  components!: ReturnReceiveComponentDto[];
}

export class ReturnReceiveViewDto {
  @ApiProperty()
  returnId!: string;

  @ApiProperty({ description: "The channel's return number, else the OpenLinker id." })
  displayNumber!: string;

  @ApiProperty({ nullable: true })
  channelName!: string | null;

  @ApiProperty({ nullable: true })
  platformType!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The name on the order, as on the label the packer holds.',
  })
  buyerName!: string | null;

  @ApiProperty({ nullable: true, description: 'What the buyer wrote, verbatim.' })
  buyerComment!: string | null;

  @ApiProperty({ nullable: true, description: "The channel's own reason label." })
  reasonLabel!: string | null;

  @ApiProperty({
    enum: ['return', 'complaint', 'exchange'],
    description:
      'A complaint is checked for the defect; an exchange already has its replacement order.',
  })
  kind!: 'return' | 'complaint' | 'exchange';

  @ApiProperty({ nullable: true })
  openedAt!: string | null;

  @ApiProperty({
    nullable: true,
    description: "The parcel's waybill, when the channel reported one.",
  })
  waybill!: string | null;

  @ApiProperty({ type: [ReturnReceiveLineDto] })
  lines!: ReturnReceiveLineDto[];
}
