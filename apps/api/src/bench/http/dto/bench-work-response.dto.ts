/**
 * Pack-bench work-list response DTOs (#2416, `W3b-3`)
 *
 * Field-by-field, never a spread — the same allowlist discipline
 * `FulfillmentWorkResponseDto` states, and here it is load-bearing twice over:
 * this response carries a buyer name, and it is the only response in the tree a
 * `packer` session can read a buyer name from.
 *
 * @module apps/api/src/bench/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BenchChannelResponseDto } from './bench-parcel-response.dto';
import {
  BenchWorkAssignmentStateValues,
  BenchWorkStateValues,
  type BenchWorkAssignmentState,
  type BenchWorkState,
} from '../../application/types/bench-work.types';

export class BenchWorkItemResponseDto {
  @ApiProperty({ nullable: true, description: 'Null when the variant is not in the catalogue' })
  name!: string | null;

  @ApiProperty() quantity!: number;

  @ApiProperty({ nullable: true, description: "The parent product's image, or null" })
  imageUrl!: string | null;
}

export class BenchWorkResponseDto {
  @ApiProperty() workId!: string;
  @ApiProperty({ description: 'Optimistic token. Required to act on this parcel.' })
  version!: number;
  @ApiProperty() orderId!: string;
  @ApiProperty({
    description:
      "The source's own order reference where it has one, and the internal order id otherwise. " +
      'Never empty — it is what the bench search matches and what a packer reads aloud.',
  })
  orderReference!: string;
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Buyer name as the source reported it. `null` is ordinary rather than a failure: with PII ' +
      'storage switched off there is no name to report, and the surface renders none.',
  })
  buyerName!: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Marketplace dispatch deadline.' })
  dispatchByAt!: string | null;
  @ApiProperty({ description: 'Which parcel of the order this is, 1-based.' })
  parcelIndex!: number;
  @ApiProperty({
    description:
      'How many parcels the order has in all — counting every one, whatever its state and ' +
      'whoever carries it out, so a split order is never described as whole.',
  })
  parcelTotal!: number;
  @ApiProperty() lineCount!: number;

  @ApiProperty({
    type: BenchChannelResponseDto,
    nullable: true,
    description:
      'The sales channel this order came from (#4367). Null when the source connection is gone.',
  })
  channel!: BenchChannelResponseDto | null;

  @ApiProperty({
    nullable: true,
    description:
      'Who the parcel is assigned to (#4373). Staff only: always null for a packer, who must never learn another packer\'s id.',
  })
  assignedToUserId!: string | null;

  @ApiProperty({
    description: 'The order is a present (#4368). Not the free-item `giftUnits`.',
  })
  isGiftOrder!: boolean;

  @ApiProperty({
    type: [BenchWorkItemResponseDto],
    description:
      'What is in the box, capped at a few lines so one rail row stays glanceable. ' +
      '`lineCount` above is the honest total, so a surface can say how many more there are.',
  })
  items!: BenchWorkItemResponseDto[];

  @ApiProperty({
    description: 'Units of this parcel that are gifts (#3935), for the rail\'s "with a gift" line. A count only.',
  })
  giftUnits!: number;
  @ApiProperty({
    description:
      'Units to confirm against the box. This is NOT a readiness signal: OpenLinker cannot see a ' +
      'shelf and never reports that stock has been picked or gathered.',
  })
  unitsToVerify!: number;
  @ApiProperty({ enum: BenchWorkStateValues })
  state!: BenchWorkState;
  @ApiPropertyOptional({ nullable: true }) holdReason!: string | null;
  @ApiPropertyOptional({ nullable: true }) holdPlacedAt!: string | null;
  @ApiPropertyOptional({
    nullable: true,
    description: 'When somebody moved this ahead of deadline order; null otherwise.',
  })
  expeditedAt!: string | null;
  @ApiProperty({
    type: [String],
    description: 'What is legal on this parcel now, decided server-side. Empty on a cancelled one.',
  })
  supportedActions!: string[];
  @ApiProperty({
    enum: BenchWorkAssignmentStateValues,
    description:
      "How this parcel's ADR-074 pre-assignment relates to the caller's own account — computed " +
      "server-side against the viewer, never a raw other-packer id.",
  })
  assignmentState!: BenchWorkAssignmentState;
  @ApiProperty({
    description:
      'May the caller claim (open, verify) this parcel? A UX affordance on top of the write ' +
      "path's own re-check — never the source of truth for it.",
  })
  claimable!: boolean;
  @ApiPropertyOptional({
    nullable: true,
    description:
      'When an operator declared this parcel finished and off the bench, or null until that act. ' +
      'The backend does not itself remove a completed parcel from this list — a closed-but-' +
      'unhandled parcel already stays selectable here — so a consumer may use this field to move ' +
      'such a row out of its own rendering of "to pack".',
  })
  completedAt!: string | null;

  @ApiProperty({
    description:
      'Whether the order has a buyer note (#3538, D12). A boolean only - the text is read through ' +
      'the parcel view. Still true when the deployment stores no note text.',
  })
  hasBuyerNote!: boolean;

  @ApiProperty({
    nullable: true,
    description:
      "When THIS parcel's buyer note was first acknowledged at the bench, or null. Per parcel.",
  })
  buyerNoteAcknowledgedAt!: string | null;
}

export class BenchRoutingReadinessResponseDto {
  @ApiProperty({ description: 'Whether packing work can reach this bench at all.' })
  ready!: boolean;
  @ApiPropertyOptional({
    nullable: true,
    enum: ['no-packing-connection', 'no-oms-connection', 'routing-off'],
    description:
      'Why no work can arrive. `null` when it can. Distinguishing this from an empty list is the ' +
      'whole point: "nothing to pack right now" and "nothing will ever arrive here" are different ' +
      'facts with different remedies.',
  })
  reason!: string | null;
}

export class BenchWorkListResponseDto {
  @ApiProperty({ type: [BenchWorkResponseDto] })
  works!: BenchWorkResponseDto[];
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Name of the connection whose packing work this is. `null` when none is set up, or when ' +
      'several are and naming one would be arbitrary. Deliberately not a warehouse name — ' +
      'nothing tells a bench which location it stands in.',
  })
  executorName!: string | null;
  @ApiProperty({ type: BenchRoutingReadinessResponseDto })
  routing!: BenchRoutingReadinessResponseDto;
  @ApiProperty({
    description:
      'How many parcels match, which may exceed the number returned. Reported so a truncated ' +
      'list can say so rather than quietly showing part of the work.',
  })
  total!: number;
}

export class BenchPackedTodayRowResponseDto {
  @ApiProperty() workId!: string;
  @ApiProperty() orderReference!: string;
  @ApiPropertyOptional({ nullable: true }) buyerName!: string | null;
  @ApiProperty() parcelIndex!: number;
  @ApiProperty() parcelTotal!: number;
  @ApiProperty() closedAt!: string;
  @ApiPropertyOptional({ nullable: true }) packedByUserId!: string | null;
  @ApiProperty({ description: 'The calling user packed this parcel (#4372)' }) mine!: boolean;
}

export class BenchPackedTodayListResponseDto {
  @ApiProperty({ type: [BenchPackedTodayRowResponseDto] })
  works!: BenchPackedTodayRowResponseDto[];
  @ApiProperty() total!: number;
}

export class BenchMetricsResponseDto {
  @ApiProperty({ description: 'Parcels this bench has closed today so far' })
  packedToday!: number;
  @ApiProperty({
    description: 'Parcels closed by the same elapsed point yesterday, for the trend comparison',
  })
  packedYesterday!: number;
  @ApiProperty({
    description:
      'The outstanding backlog across every connection routed to this packing executor ' +
      '("all benches" — every executor connection, never a physical location this product has ' +
      'no concept of).',
  })
  toPackAllBenches!: number;
  @ApiProperty({ description: 'Parcels the CALLING user packed today (#4372): "Twoje dziś". Counted in SQL, so correct past any list cap.' })
  packedTodayByViewer!: number;
}
