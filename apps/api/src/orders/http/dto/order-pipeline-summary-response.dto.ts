/**
 * Order Pipeline Summary Response DTO
 *
 * Response shape for GET /orders/pipeline-summary (#4552) - the Start page's
 * order strip. Mirrors `OrderPipelineSummary` in `@openlinker/core/orders`.
 *
 * The six steps count orders placed in the window (`placedAt`, falling back
 * to the ingestion time) that are not cancelled and not hidden. They are
 * mutually exclusive - precedence failed, delivered, shipped, packed, to pack,
 * new - but do not partition the window. `dueToday` is scoped by deadline
 * instead of placement.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';

export class OrderPipelineSummaryResponseDto {
  @ApiProperty({
    description:
      'Ready orders (not awaiting mapping, not deleted at the source) that are not on the pack bench, not packed and not shipped.',
  })
  new!: number;

  @ApiProperty({
    description:
      'Ready orders with a live pack-bench work whose box is not shut (the `onPackBench` predicate of GET /orders/status-summary), not packed and not shipped.',
  })
  toPack!: number;

  @ApiProperty({
    description:
      'Ready orders marked packed (`?packed=true`) that have not shipped yet.',
  })
  packed!: number;

  @ApiProperty({
    description: 'Orders whose fulfillment rollup is `dispatched` (`?fulfillmentState=dispatched`).',
  })
  shipped!: number;

  @ApiProperty({
    description: 'Orders whose fulfillment rollup is `delivered` (`?fulfillmentState=delivered`).',
  })
  delivered!: number;

  @ApiProperty({
    description:
      'Orders awaiting product mapping (`recordStatus = awaiting_mapping`) - what the failed-orders page lists.',
  })
  failed!: number;

  @ApiProperty({
    description:
      'Orders not shipped and not cancelled whose ship-by deadline (`dispatchByAt`) falls inside the window, whatever their placement date. With the default window this is "dispatch due today".',
  })
  dueToday!: number;
}
