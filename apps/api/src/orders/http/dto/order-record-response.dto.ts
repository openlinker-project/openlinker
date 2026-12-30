/**
 * Order Record Response DTO
 *
 * Response shape for a single order record. Used in both list and detail responses.
 * Dates are serialised as ISO 8601 strings.
 *
 * @module apps/api/src/orders/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  OrderRecordStatusValues,
  SYNC_ATTEMPTS_PER_DESTINATION_CAP,
  SlaStateValues,
  FulfillmentRollupStateValues,
  PaymentMethodValues,
  OrderRefundStateValues,
  type OrderRefundState,
} from '@openlinker/core/orders';
import {
  OrderRecordStatus,
  SlaState,
  FulfillmentRollupState,
  BuyerTaxId,
  FulfillmentRoutingSkipReasonValues,
  type FulfillmentRoutingSkipReason,
  type PaymentMethod,
} from '@openlinker/core/orders';
import {
  DestinationRoutingBlockReasonValues,
  GiftDocumentFormValues,
} from '@openlinker/core/orders';
import type { DestinationRoutingBlockReason } from '@openlinker/core/orders';
import { GiftDocumentForm } from '@openlinker/core/orders';
import {
  OrderLifecyclePhaseValues,
  HoldReasonValues,
  type OrderLifecyclePhase,
  type HoldReason,
} from '@openlinker/core/order-lifecycle';
import { DisplayStatusDto } from './display-status.dto';
import { OrderParcelDto } from './order-parcel.dto';
import { OrderHoldDto } from './order-hold-response.dto';
import { OrderShippingNoticeEntryDto } from './order-shipping-notice-entry.dto';
import { OrderPaymentWritebackEntryDto } from './order-payment-writeback-entry.dto';
import { OrderEditsViewDto } from './order-edit-response.dto';
import {
  FulfillmentBlockReasonValues,
  type FulfillmentBlockReason,
} from '@openlinker/core/fulfillment';
import {
  SalesDocumentGateBlockReasonValues,
  SalesDocumentUnresolvedReasonValues,
} from '@openlinker/core/sales-documents';
import type {
  SalesDocumentGateBlockReason,
  SalesDocumentUnresolvedReason,
} from '@openlinker/core/sales-documents';
import { OrderAmendmentChangeDto } from './order-amendment-change.dto';
import { OrderOmsAttentionEntryDto } from './order-oms-attention-entry.dto';
import { OrderSyncStatusResponseDto } from './order-sync-status-response.dto';
import { SyncAttemptResponseDto } from './sync-attempt-response.dto';
import type { OrderInvoiceProjectionDto } from './order-invoice-projection.dto';
import { OrderReservationShortfallDto } from './order-reservation-shortfall.dto';
import { OrderHandledInOpenLinkerDto } from './order-handled-in-openlinker.dto';
import { OrderOpenReturnDto } from './order-open-return.dto';
import { OrderDeliveryResolutionDto } from './order-delivery-resolution.dto';
import { OrderDeliveryRiderDto } from './order-delivery-rider.dto';
import { SalesDocumentViewResponseDto } from './sales-document-view-response.dto';
import { SalesDocumentBlockParamsDto } from './sales-document-block-params.dto';

export class OrderBundleComponentDto {
  @ApiProperty({ description: 'Physical line id of the component' }) lineId!: string;
  @ApiProperty() variantId!: string;
  @ApiProperty() productId!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) name!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) sku!: string | null;
  @ApiProperty({ description: 'Units for the whole line' }) quantity!: number;
  @ApiProperty({ description: 'Units in ONE bundle unit' }) perUnit!: number;
  @ApiPropertyOptional() giftSlot?: boolean;
  @ApiPropertyOptional({
    description: "The gift slot's own document form (#3940); absent means as in settings",
    enum: GiftDocumentFormValues,
  })
  giftDocumentForm?: GiftDocumentForm;
}

export class OrderBundleLineDto {
  @ApiProperty({ description: 'Commercial line id (the line the buyer paid for)' }) lineId!: string;
  @ApiProperty() bundleVariantId!: string;
  @ApiProperty({ description: 'Definition version the order was frozen with' }) version!: number;
  @ApiProperty({
    description:
      'True when the bundle has been changed since this order was frozen: the order still ships the composition it holds.',
  })
  olderComposition!: boolean;
  @ApiProperty({ type: [OrderBundleComponentDto] }) components!: OrderBundleComponentDto[];
}

export class OrderMultipackHoldDto {
  @ApiProperty({ description: 'The channel line id' }) lineId!: string;
  @ApiProperty({ description: 'Units of the product per unit ordered' }) packQuantity!: number;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The offer title the channel sent',
  })
  lineName!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The variant the offer maps to; null when the offer is not mapped to one',
  })
  variantId!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) productName!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) sku!: string | null;
}

export class OrderRefundStateDto {
  @ApiProperty({ enum: OrderRefundStateValues })
  state!: OrderRefundState;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Decimal string, or null when unknown.',
  })
  refundedAmount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  currency!: string | null;
}

export class OrderRecordResponseDto {
  @ApiProperty({ description: 'Internal order ID (e.g. ol_order_...)' })
  internalOrderId!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Internal customer ID' })
  customerId!: string | null;

  @ApiProperty({ description: 'Source connection ID' })
  sourceConnectionId!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Source event ID for tracking' })
  sourceEventId!: string | null;

  @ApiProperty({
    description:
      'Order snapshot (PII-aware). On the detail read only (#1224), it may carry an optional neutral ' +
      '`invoice` sub-tree (shape: OrderInvoiceProjectionDto) when a latest invoice record exists for the order; ' +
      'the list read never includes it.',
  })
  orderSnapshot!: Record<string, unknown> & { invoice?: OrderInvoiceProjectionDto };

  @ApiProperty({ type: [OrderSyncStatusResponseDto], description: 'Sync status per destination' })
  syncStatus!: OrderSyncStatusResponseDto[];

  @ApiProperty({
    type: [SyncAttemptResponseDto],
    description:
      `Per-destination attempt history (append-only, capped at ${SYNC_ATTEMPTS_PER_DESTINATION_CAP} ` +
      'most-recent entries per destination). Used by the activity timeline to preserve ' +
      'failure → retry → success narrative.',
  })
  syncAttempts!: SyncAttemptResponseDto[];

  @ApiProperty({ description: 'Order creation timestamp (ISO 8601)' })
  createdAt!: string;

  @ApiProperty({
    description:
      'Record resolution status. "ready" = all item refs resolved (orderSnapshot contains internal IDs). ' +
      '"awaiting_mapping" = item refs unresolved (orderSnapshot contains raw IncomingOrder with external offer refs); ' +
      'self-healing once the mapping lands. "source_deleted" (#1689) = at least one item ref is permanently ' +
      'unresolvable — the mapped variant was deleted at its master (#1599).',
    enum: OrderRecordStatusValues,
  })
  recordStatus!: OrderRecordStatus;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Operator-facing reason item resolution failed at ingestion (#1689), set alongside ' +
      'recordStatus = "awaiting_mapping" | "source_deleted". null for a "ready" record.',
  })
  mappingFailureReason!: string | null;

  @ApiPropertyOptional({
    // `BuyerTaxId` is `string | null | undefined`, and `design:type` reflection
    // over a union emits `Object` - so without this the published schema would
    // type the property `object` and a generated client would follow it.
    type: String,
    nullable: true,
    example: '5213796333',
    description:
      'Buyer tax id as the source asserted it (#2599/#3180) - THREE states, not two, ' +
      'because "the buyer has none" and "the source said nothing" decide different ' +
      'fiscal documents. The key is ABSENT when the source asserted nothing (this is ' +
      'also what a deployment running with `OL_STORE_PII=false` always reads, since ' +
      'nothing is persisted there - it is byte-identical to an ordinary unasserted ' +
      'value, never a false "asserted none"); `null` when the source positively ' +
      'asserted the buyer has no tax id; a non-empty string, verbatim and unformatted, ' +
      'when one was reported. Read server-side through `decodeBuyerTaxIdColumn`, never ' +
      'a bare `IS NOT NULL` - that misreads the asserted-none row as present. Never ' +
      'validated or normalised: core is country-agnostic and does not judge tax-id ' +
      'formats or add a country prefix. ' +
      'DETAIL READ ONLY - GET /orders/:id sets it; the paged list never does. It is a ' +
      'buyer-identifying value with no list consumer, and the list is the hottest order ' +
      'read in the product, so it is scoped by data minimisation rather than by query ' +
      'cost (the `activeHold` precedent below narrows for the other reason). ' +
      'CONSEQUENCE: on a list row the key is always absent, and absence there is a ' +
      'property of the ENDPOINT, not an assertion about the order - a list consumer must ' +
      'never render it as "not asserted by the source". Adding one means moving this back ' +
      'onto the shared projection deliberately, not reading the gap.',
  })
  buyerTaxId?: BuyerTaxId;

  @ApiProperty({
    description:
      'True when an operator has edited this order in OpenLinker (#3542, D9): its address, line ' +
      'quantities or delivery method differ from what the channel reported. `orderSnapshot` is then ' +
      'the order AS EDITED; the channel keeps its original. Cheap, so it is on every list row.',
  })
  editedInOpenLinker!: boolean;

  @ApiProperty({
    description:
      'True when an operator edit of a line no longer matches any line the channel reports (a ' +
      're-ingestion renamed or dropped the line id). The edit is kept but not applied; the detail ' +
      '`edits.unmatchedLineEdits` names it. Cheap, so it is on every list row.',
  })
  editsNeedAttention!: boolean;

  @ApiPropertyOptional({
    type: OrderEditsViewDto,
    nullable: true,
    description:
      "The order beside the channel's own record of it: every edited figure given twice (channel " +
      'original and after the edit), plus the edit history. DETAIL READ ONLY (it reads the change ' +
      'history, one query); null on an order nobody edited.',
  })
  edits?: OrderEditsViewDto | null;

  @ApiPropertyOptional({
    enum: SalesDocumentGateBlockReasonValues,
    nullable: true,
    description:
      'Why OpenLinker issued no fiscal document for this order (#2100, ADR-041 decision 11). ' +
      'null when nothing is blocking it — including the ordinary cases of already invoiced, ' +
      'no invoicing connection, and waiting for the trigger condition. Independent of ' +
      'recordStatus: an order can be ready and synced while still carrying a block.',
  })
  salesDocumentBlockReason!: SalesDocumentGateBlockReason | null;

  @ApiPropertyOptional({
    enum: DestinationRoutingBlockReasonValues,
    nullable: true,
    description:
      "How a fulfilment routing decision narrowed this order's destination fan-out (#2703/#2704). " +
      'null when routing narrowed nothing and at least one destination was reached. ' +
      '"routed-to-no-destination" is a working router making a DECISION and is rendered neutrally. ' +
      '"no-destination-configured" (#3959) means no connection other than the source can create ' +
      'orders, so there is nothing to copy the order to; also neutral. "no-active-destination" ' +
      'means such connections exist but none is active, and the order is copied once one is. ' +
      'The routed-* rest name a destination the router asked for that OpenLinker could not reach. ' +
      'Independent of health and of salesDocumentBlockReason.',
  })
  destinationRoutingBlockReason!: DestinationRoutingBlockReason | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'PII-free elaboration of destinationRoutingBlockReason — connection ids and counts only, ' +
      'never buyer data. null when there is no reason or nothing further to say.',
  })
  destinationRoutingBlockDetail!: string | null;

  @ApiPropertyOptional({
    enum: SalesDocumentUnresolvedReasonValues,
    nullable: true,
    description:
      'The routing reason paired with a "unresolved-routing" block (ADR-041 §107); null for ' +
      'every other reason. This is the value operator-facing copy keys on — "routing was ' +
      'unresolved" is not actionable, "no primary invoicing connection" is.',
  })
  salesDocumentUnresolvedReason!: SalesDocumentUnresolvedReason | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'PII-free elaboration of the block reason (ids and counts only, e.g. "3 invoicing ' +
      'connections, none marked primary"), rendered to the operator verbatim.',
  })
  salesDocumentBlockDetail!: string | null;

  @ApiPropertyOptional({
    type: SalesDocumentBlockParamsDto,
    nullable: true,
    description:
      'The values behind salesDocumentBlockDetail (#3866): ids, counts and codes the ' +
      "frontend phrases in the operator's language. Null when the block has none.",
  })
  salesDocumentBlockParams!: SalesDocumentBlockParamsDto | null;

  @ApiProperty({
    type: [OrderOmsAttentionEntryDto],
    description:
      'Inert states this order carries (#2352/#2356) — what OpenLinker STOPPED deciding about it. ' +
      'Empty for an ordinary order, and empty on every install until a producer writes the column. ' +
      'This is NOT the `needs_attention` health bucket: that bucket is a member of a partition and ' +
      'means a sync failure, while this is an orthogonal axis, so an order is routinely one, the ' +
      'other, or both. Keyed by PRODUCER, so an order can carry several at once.',
  })
  omsAttention!: OrderOmsAttentionEntryDto[];

  @ApiProperty({
    type: [OrderPaymentWritebackEntryDto],
    description:
      'Per destination shop: whether a payment that arrived after the shop got the order reached ' +
      'it (#3963). Empty for an order no shop got before it was paid, and for every order ' +
      'provisioned before this feature that has not been paid since.',
  })
  paymentWriteback!: OrderPaymentWritebackEntryDto[];

  @ApiPropertyOptional({
    type: [OrderShippingNoticeEntryDto],
    description:
      'Per connection (the source channel first, then each shop copy): what it answered when ' +
      'OpenLinker told it the order shipped (#4385). DETAIL READ ONLY. An empty array means ' +
      'nothing was relayed yet. `errorDetail` is returned to admins only.',
  })
  shippingNotice?: OrderShippingNoticeEntryDto[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      'When the CURRENT sales-document hold started (ISO 8601), or null when the order is not ' +
      'held and never has been (#2248). The reason column is level-triggered and nulled the ' +
      'moment it clears, so this is the only clock an operator-facing age can run on. Stamped ' +
      'on the none-to-blocked transition only, so a change of reason inside one episode does ' +
      'not reset it.',
  })
  salesDocumentBlockedAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'When the current hold ended (ISO 8601), cleared whenever a new one starts, so the pair ' +
      'with salesDocumentBlockedAt always describes one episode. It is what lets the timeline ' +
      'say the order was held and then released — the reason itself is gone by then.',
  })
  salesDocumentBlockReleasedAt!: string | null;

  @ApiPropertyOptional({
    type: [OrderReservationShortfallDto],
    description:
      'Still-open reservation shortfall episodes for this order (#2349) — the ' +
      'master dropped below what OpenLinker already promised, and this order ' +
      'is one the shortfall lands on. Nothing was silently reduced. Carried by ' +
      'BOTH the detail read and the list read (#2350) — the list read batches ' +
      'one projection across the whole page rather than an N+1 of per-row ' +
      'lookups, so it costs no per-row cost either. Absent means nothing was ' +
      'reported for this order, never a positive assertion that it is fine: ' +
      'the projection is best-effort and degrades to absent on failure.',
  })
  reservationShortfalls?: OrderReservationShortfallDto[];

  @ApiPropertyOptional({
    type: DisplayStatusDto,
    description:
      'The status an operator reads (#4662), decided by the server. Present on `GET /orders` and ' +
      '`GET /orders/:id`; absent on a write response, which is refetched. `fulfillmentState` is ' +
      'not a substitute: it reads `dispatched` for a parcel that only has a label.',
  })
  displayStatus?: DisplayStatusDto;

  @ApiPropertyOptional({
    type: OrderParcelDto,
    nullable: true,
    description:
      'The outbound shipment that speaks for the status. `null` means the order has none; ABSENT ' +
      'means it could not be read, so a client must not offer a new label.',
  })
  parcel?: OrderParcelDto | null;

  @ApiPropertyOptional({
    type: OrderRefundStateDto,
    description:
      "Refund state derived on read from the order's refund records (#4130): `partial` when " +
      'refunds are between zero and the order total, `full` when they reach it, `unknown` when ' +
      'a currency mismatch, a tax-exclusive total or a missing total makes the comparison ' +
      'meaningless. A separate fact from the channel-reported payment status, which the next ' +
      'poll rewrites. Absent means no refund was recorded or the read failed, never a positive ' +
      '"not refunded" claim.',
  })
  refundState?: OrderRefundStateDto;

  @ApiPropertyOptional({
    type: OrderOpenReturnDto,
    description:
      'The Status-group "open return" badge (#2998). Absent means no OPEN return was found for ' +
      'this order, never a positive "no returns" claim — the batched projection is best-effort ' +
      'and degrades to absent on a failed read. "Open" is the `/returns` list\'s own `all_open` ' +
      'segment predicate, reused rather than redefined. An orphan return (unattributed to any ' +
      'order) can never contribute to this field by construction.',
  })
  openReturn?: OrderOpenReturnDto;

  @ApiPropertyOptional({
    type: OrderHandledInOpenLinkerDto,
    description:
      'The packing position of an order OpenLinker handles itself (#3482): the OMS router sent it ' +
      'to the pack bench instead of mirroring it to a product master, so it has no destination ' +
      'rows and would otherwise read "No destinations". Absent means NO LIVE WORK was found, ' +
      'never a positive "not routed" claim - the batched read is best-effort and degrades to ' +
      'absent on failure. A separate, non-partitioning field: it is never a health bucket.',
  })
  handledInOpenLinker?: OrderHandledInOpenLinkerDto;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Tag ids assigned to this order (#3532, D34). Absent means "not projected on this read" ' +
      '(never used today — every read that returns this DTO batches it); an empty array is a ' +
      'positive "no tags".',
  })
  tagIds?: string[];

  @ApiProperty({ description: 'Order last-update timestamp (ISO 8601)' })
  updatedAt!: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Marketplace dispatch (ship-by) deadline (ISO 8601), derived from the source dispatch window (#927). ' +
      'null when the source exposes no dispatch SLA. Surfaced top-level so the list SLA column / sort / filter ' +
      'and the detail countdown read it without parsing the snapshot.',
  })
  dispatchByAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Instant the source reported this order cancelled (ISO 8601, #1984). null = never cancelled. ' +
      'Set once and never cleared — a later re-poll of a cancelled order cannot change this timestamp.',
  })
  cancelledAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Instant the buyer data retention rule hid this order from the default lists (ISO 8601, #4289). ' +
      'null = visible. The order is never deleted and still opens by id.',
  })
  hiddenAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Instant the buyer personal data of this order was erased (ISO 8601, #4289). null = not erased. ' +
      'Once set, the buyer shows as a placeholder code and the data cannot return through re-ingestion.',
  })
  personalDataErasedAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Instant an operator marked this order packed (ISO 8601, #2287). null = not packed. ' +
      'A fact, not a state: independent of recordStatus / fulfillmentState / slaState, and it gates nothing. ' +
      'Set once — a repeat mark replays the original stamp rather than re-stamping.',
  })
  packedAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'OL user id of whoever marked this order packed (#2287). null when not packed. ' +
      'Moves as one group with packedAt, so the FIRST actor is never overwritten.',
  })
  packedByUserId!: string | null;

  @ApiProperty({
    description:
      'Whether the source reported a non-empty buyer note (#3538). On the SHARED projection (list and detail): ' +
      'a denormalised boolean, so the list can badge and filter without the note text. Carries no content, so it is ' +
      'written even under `OL_STORE_PII=false`. false covers both "no note" and "unknown"; the detail read ' +
      '`buyerNote` tells them apart where the text is stored.',
  })
  hasBuyerNote!: boolean;

  @ApiProperty({
    description:
      'Unread buyer-message threads on this order (#3608). A denormalised count, so the list can mark and filter ' +
      'orders without reading the threads. Never a health bucket (D22).',
  })
  unreadBuyerMessages!: number;

  @ApiProperty({
    description:
      'This order is a present (#4368): the pack bench shows a gift chip and prints a priceless packing slip. ' +
      'NOT the free-item gift line (`giftUnits`). False for every order that predates the flag.',
  })
  isGiftOrder!: boolean;

  @ApiProperty({
    description:
      'Whether the order froze at least one bundle definition at ingestion (#3935). On the SHARED ' +
      'projection so the list can mark bundle orders without the detail-only bundle lines.',
  })
  hasBundle!: boolean;

  @ApiProperty({
    enum: ['present', 'none', 'unknown'],
    description:
      'What the list can say about the buyer note without its text (#3538). `present` = `hasBuyerNote`; ' +
      '`none` = the source asserted the buyer left no note; `unknown` = the source could not say. Under ' +
      '`OL_STORE_PII=false` no note text is stored, so a row with no note cannot tell none from unknown and ' +
      'reads `unknown`. On the SHARED projection (list and detail).',
  })
  buyerNoteState!: 'present' | 'none' | 'unknown';

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'First non-empty line of the buyer note, trimmed and cut to 120 characters (#3538), with no ellipsis ' +
      'added - the client truncates visually. null when the text is not stored or there is no note. The list ' +
      'already shows buyer identity, so a one-line preview is not a new disclosure class. Never returned by MCP.',
  })
  buyerNotePreview!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'ISO 3166-1 alpha-2 country of the shipping address (#3538, D7). null = unknown (no address); never a default. ' +
      'Country is not personal data and survives `OL_STORE_PII=false`.',
  })
  shippingCountry!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Billing-address counterpart of `shippingCountry` (#3538, D7). null = unknown.',
  })
  billingCountry!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'How many OTHER, earlier orders the same resolved customer identity has in OpenLinker (#3538, D7). ' +
      'Computed by OpenLinker at ingestion, never read from a channel. null = unknown (the order has no resolved customer).',
  })
  buyerOrderCount!: number | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      "The buyer's checkout note to the seller (#3538). THREE states: a string is the note verbatim; null means the " +
      'source asserted the buyer left none; the key is ABSENT when the source could not say - and also when the deployment ' +
      'runs with `OL_STORE_PII=false`, which stores no note text (see `hasBuyerNote`, which is still written). ' +
      'DETAIL READ ONLY - GET /orders/:id sets it; the paged list never does. Free text may carry a phone number or ' +
      'a parcel locker, so it follows the buyer-tax-id data-minimisation rule. Never returned by MCP `get_order`.',
  })
  buyerNote?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'When an operator first marked the buyer note read (ISO 8601, #3538). null = unread. DETAIL READ ONLY; ' +
      'fill-once, so a second reader never moves it.',
  })
  buyerNoteReadAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'OL user id of whoever first marked the note read (#3538). Moves with `buyerNoteReadAt`.',
  })
  buyerNoteReadByUserId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'When the buyer note text last changed while a different text was stored (ISO 8601, N-22). null = never ' +
      'changed. A changed text resets the read marker but NOT bench acknowledgements, so a surface compares this ' +
      'with `buyerNoteAcknowledgements[].acknowledgedAt` to say the note changed after it was read. DETAIL READ ONLY.',
  })
  buyerNoteChangedAt?: string | null;

  @ApiPropertyOptional({
    type: () => [BuyerNoteAcknowledgementDto],
    nullable: true,
    description:
      'Per-parcel acknowledgements of the buyer note at the pack bench (#3538, D12), oldest first - one entry per ' +
      'FulfillmentWork that was acknowledged. Feeds the order Activity timeline ("Buyer note read at the bench"). ' +
      'DETAIL READ ONLY; an unacknowledged parcel is simply absent. `null` means the acknowledgements could not be loaded (distinct from `[]`, loaded and none).',
  })
  buyerNoteAcknowledgements?: BuyerNoteAcknowledgementDto[] | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Instant OpenLinker last observed the SOURCE amend this order after ingestion (ISO 8601, #2283) — ' +
      'a line removed, added or re-quantified, or the shipping address edited. null = never observed amended. ' +
      'An internal fact: it moves no status and gates nothing.',
  })
  lastAmendedAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: [OrderAmendmentChangeDto],
    description:
      'What changed at lastAmendedAt (#2283) — the most recent observation only, not a history. ' +
      'PII-free by construction: line ids, SKUs and quantities verbatim, and for an address change only ' +
      'the NAMES of the fields that moved, never their values.',
  })
  lastAmendmentChanges!: OrderAmendmentChangeDto[] | null;

  @ApiProperty({
    description:
      'True when `dispatchByAt` is an OL-side ESTIMATE rather than a marketplace-authoritative ' +
      "commitment (#1776). Derived from the snapshot dispatch window's `estimated` flag: Erli derives " +
      'its ship-by from per-offer (falling back to connection-default) handling time and marks it estimated; ' +
      'Allegro carries the platform-authoritative dispatch time and leaves it false. The FE renders a subtle ' +
      '"~" qualifier next to the ship-by badge when true.',
  })
  dispatchByEstimated!: boolean;

  @ApiProperty({
    enum: FulfillmentRollupStateValues,
    description:
      'Per-order fulfillment rollup (#1108) of the order\'s shipment lifecycle. "not-shipped" when no shipment has progressed (also the default for orders with no shipments).',
  })
  fulfillmentState!: FulfillmentRollupState;

  @ApiProperty({
    enum: SlaStateValues,
    description:
      'Ship-by SLA bucket (#1108), server-derived from dispatchByAt + fulfillmentState (cleared to "none" once shipped). The single source of truth the list badge + filter agree on; the FE renders only the live countdown from dispatchByAt.',
  })
  slaState!: SlaState;

  @ApiProperty({
    enum: OrderLifecyclePhaseValues,
    description:
      'Derived lifecycle phase (#2309, ADR-059) — "what is this order waiting on, and who holds ' +
      'it up". Server-derived by the one pure `deriveOrderLifecyclePhase`, whose SQL twin backs ' +
      'the `?phase=` filter, so the badge and the filter always agree. CLOCK-FREE, unlike ' +
      'slaState: two reads of an unchanged order can never differ. A SECOND ORTHOGONAL ' +
      'PARTITION beside the order-health buckets, never a sixth one — a held order is usually ' +
      'also synced. Nothing persists a phase; it is recomputed from facts each read.',
  })
  lifecyclePhase!: OrderLifecyclePhase;

  @ApiPropertyOptional({
    type: OrderDeliveryResolutionDto,
    description:
      "Read-only projection (#1791) of how fulfillment routing resolved for this order's delivery " +
      'method — the outcome IFulfillmentRoutingService.resolve computes. Present on both the list and ' +
      'detail reads when the order carries a source delivery method; absent otherwise. Never changes ' +
      'routing behaviour — a pure derived read.',
  })
  deliveryResolution?: OrderDeliveryResolutionDto;

  @ApiPropertyOptional({
    type: OrderDeliveryRiderDto,
    description:
      'Read-only actionable delivery hint (#1792) for a "default"-resolved order — Add mapping / ' +
      'Connect {carrier} / nothing. Present alongside deliveryResolution when the order carries a ' +
      'source delivery method; absent otherwise. The heuristic only picks which hint to show — it ' +
      'never influences routing/dispatch.',
  })
  deliveryRider?: OrderDeliveryRiderDto;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Source delivery method id (#1791) — the Add-mapping deep-link target.',
  })
  sourceDeliveryMethodId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Source delivery method label (#1791).',
  })
  sourceDeliveryMethodName?: string | null;

  @ApiPropertyOptional({
    enum: HoldReasonValues,
    nullable: true,
    description:
      'Why this order is currently held, or null (#2340/#2341). On the SHARED projection, so it ' +
      'reaches the list and the detail read from one place at no query cost — the column is ' +
      "already loaded. It is #2340's DISPLAY CACHE with an hourly repair window: a badge may " +
      'render it, and no GATE may read it. Whether an order is held is decided through ' +
      "IOrderHoldService.getOpenHold against order_holds (the epic's L4 exit criterion).",
  })
  activeHoldReason!: HoldReason | null;

  @ApiPropertyOptional({
    enum: FulfillmentRoutingSkipReasonValues,
    nullable: true,
    description:
      'Why OpenLinker deliberately did NOT route this order to the pack bench while the OMS is on ' +
      "(#3455): `own-shop-order` (placed in the operator's own shop), `shipped-by-other-system` (a " +
      'fulfilment routing rule sends its delivery method to another system), `mirrored-before-routing` ' +
      '(the product master already had it before routing was switched on), `source-fulfilled` (the ' +
      'marketplace asserts it ships the order itself). null when the order was ' +
      'routed, has not been decided yet, or no connection claims sourcing (the OMS is off). NOT a hold: ' +
      "a skipped order follows today's path and is mirrored to its destinations as usual.",
  })
  fulfillmentRoutingSkipReason!: FulfillmentRoutingSkipReason | null;

  @ApiPropertyOptional({
    enum: FulfillmentBlockReasonValues,
    nullable: true,
    description:
      'Why fulfilment routing is HOLDING this order in OpenLinker with no work object explaining it ' +
      '(#2396, readable since #3485), or null. A held order is not mirrored to any destination. ' +
      'With the OMS on: `routing-refused` (the plan could not be committed, typically a line out of ' +
      'stock; re-routed automatically), `routing-no-shipping-address` (clears when the source sends ' +
      'an address), `routing-failed` (re-routed automatically), `routing-awaiting-payment` (the order is ' +
      'not paid yet; routed when the source reports the payment, #4033). The others are transient routing ' +
      'states. Opposite of `fulfillmentRoutingSkipReason`, which is NOT a hold.',
  })
  fulfillmentBlockReason!: FulfillmentBlockReason | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'PII-free elaboration of `fulfillmentBlockReason` (ids and causes only), rendered verbatim; ' +
      'null when there is no block or nothing to add.',
  })
  fulfillmentBlockDetail!: string | null;

  @ApiProperty({
    enum: PaymentMethodValues,
    description:
      'How the buyer pays (#3294): `online`, `bank_transfer`, `cash_on_delivery` or `unknown`. ' +
      '`unknown` means the source did not report it or it could not be mapped with confidence - ' +
      'it is never a guess, and it never pre-fills a cash-on-delivery amount or selects an invoice ' +
      'payment form. Orders ingested before this field existed read `unknown`. Independent of the ' +
      'payment status carried in the order snapshot.',
  })
  paymentMethod!: PaymentMethod;

  @ApiPropertyOptional({
    type: OrderHoldDto,
    nullable: true,
    description:
      'The open hold on this order, or null (#2341). DETAIL READ ONLY — absent on the list, where ' +
      'resolving it would be one query per row. Read it as `.nullish()`, never `.optional()` (#939).',
  })
  activeHold?: OrderHoldDto | null;

  @ApiPropertyOptional({
    type: [OrderHoldDto],
    description:
      'Every hold this order has carried, newest first — the operator-facing audit trail (#2341). ' +
      'DETAIL READ ONLY, same as activeHold above.',
  })
  holdHistory?: OrderHoldDto[];

  @ApiPropertyOptional({
    type: () => [OrderBundleLineDto],
    description:
      'The bundle lines of this order with the components they were frozen with (#3624). DETAIL READ ONLY. ' +
      'Absent when the order holds no bundle.',
  })
  bundleLines?: OrderBundleLineDto[];

  @ApiPropertyOptional({
    type: () => OrderMultipackHoldDto,
    description:
      'Set while this order is held because a channel line sells several units of one product and no bundle defines them (#3624). ' +
      'DETAIL READ ONLY. Names the product the offer maps to, which is what a "create bundle N x product" action needs.',
  })
  multipackHold?: OrderMultipackHoldDto;

  @ApiPropertyOptional({
    type: () => [OrderMultipackHoldDto],
    description:
      'Every held multipack line (#3520). An order can hold several; each needs its own confirmation. DETAIL READ ONLY.',
  })
  multipackHolds?: OrderMultipackHoldDto[];

  @ApiPropertyOptional({
    type: SalesDocumentViewResponseDto,
    description:
      'The per-order sales-document projection (#2517, ADR-065) - the routed document kind, the state ' +
      'on the axis belonging to that kind, the persisted block reasons verbatim, and any record held ' +
      'on another connection. Carried on BOTH the list and the detail read, in the same shape ' +
      'GET /orders/:internalOrderId/sales-document serves, so a row and the panel opened from it can ' +
      'never describe one order differently and the list needs no second request per row. Optional ' +
      'only because the projection is a separate read: it is populated for every order the read ' +
      'resolves, and an order with NO document at all is present with `document: null`, never absent.',
  })
  salesDocument?: SalesDocumentViewResponseDto;
}

/** One parcel's bench acknowledgement of the buyer note (#3538). */
export class BuyerNoteAcknowledgementDto {
  @ApiProperty({ description: 'The FulfillmentWork (parcel) that was acknowledged.' })
  workId!: string;

  @ApiProperty({ description: 'When the parcel was acknowledged (ISO 8601).' })
  acknowledgedAt!: string;

  @ApiPropertyOptional({ nullable: true, description: 'OL user id of the packer, or null.' })
  acknowledgedByUserId!: string | null;
}
