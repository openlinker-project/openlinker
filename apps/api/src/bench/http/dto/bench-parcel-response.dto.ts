/**
 * Bench parcel response DTOs (#2418, `W3b-5`, spec §§ 2.4–2.6)
 *
 * The wire shape of one box.
 *
 * ## Every one of these is an explicit ALLOWLIST
 *
 * The controller maps field by field, never by spread, and the class properties
 * below ARE the disclosure. #2413 closed `/orders` to `packer` because
 * `orderSnapshot` carries the buyer's name, email and both un-redacted addresses;
 * the bench reads the parcel through the WORK instead, and this is what it gets:
 * a reference, a name, the lines' catalogue identity, and counts. No address, no
 * email, no phone, no total, no price.
 *
 * That list is also story D4's guarantee. The surface interrupts when this
 * projection changes; there is nothing in it a buyer's address edit could move,
 * so an interruption fired by one is not something to avoid — it is not
 * expressible.
 *
 * @module apps/api/src/bench/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { FulfillmentProcessorKindValues, type FulfillmentProcessorKind } from '@openlinker/core/mappings';
import {
  PackAfterDoneValues,
  PackDoneCheckValues,
  PackShelfValues,
  type PackAfterDone,
  type PackDoneCheck,
  type PackShelf,
} from '@openlinker/oms';
import {
  ParcelReopenRefusalValues,
  ParcelUndoRefusalValues,
  ParcelVerificationRefusalValues,
} from '@openlinker/core/fulfillment';

import {
  BenchBuyerNoteAcknowledgementRefusalValues,
  BenchClaimRefusalValues,
  BenchCompletionRefusalValues,
  BenchUndoCompletionRefusalValues,
  BenchParcelRefusalValues,
  BenchSourceChangeTakenOutRefusalValues,
} from '../../application/types/bench-parcel.types';

export class BenchLineBundleResponseDto {
  @ApiProperty({ description: 'The commercial (bundle) line id; components of one bundle share it' })
  lineId!: string;

  @ApiProperty({ nullable: true, type: String, description: 'The bundle name the buyer saw' })
  name!: string | null;

  @ApiProperty({
    description:
      'This component is the free gift of the set (#3934): the packer is told to include it, and no price or cost is attached',
  })
  giftSlot!: boolean;
}

export class BenchSourceChangeTakeOutResponseDto {
  @ApiProperty({ description: 'The work line the units belong to' })
  workLineId!: string;

  @ApiProperty({ description: 'Units in the box beyond what the order now asks for' })
  units!: number;
}

export class BenchSourceChangeResponseDto {
  @ApiProperty({
    type: [BenchSourceChangeTakeOutResponseDto],
    description: 'What the packer must take back out of the box. Empty when nothing has to come out.',
  })
  takeOut!: BenchSourceChangeTakeOutResponseDto[];
}

export class BenchPackingStepResponseDto {
  @ApiProperty() index!: number;
  @ApiProperty() text!: string;
  @ApiProperty({ nullable: true, description: 'When a packer ticked this step at THIS parcel; null until then' })
  tickedAt!: string | null;
}

export class BenchParcelLineResponseDto {
  @ApiProperty({ description: 'Id of this line within the work object' })
  workLineId!: string;

  @ApiProperty({
    nullable: true,
    type: () => BenchLineBundleResponseDto,
    description: 'The bundle this line is a component of (#3624); null for an ordinary line',
  })
  bundle!: BenchLineBundleResponseDto | null;

  @ApiProperty({
    description:
      'The line is itself a gift (#3935): a promotion, the channel or an operator added it. A marker only, no price or cost.',
  })
  gift!: boolean;

  @ApiProperty({ description: 'Internal product-variant id (ol_variant_*)' })
  productVariantId!: string;

  @ApiProperty({
    nullable: true,
    description:
      "The product's name, or null when the variant is not in OpenLinker's catalogue. Null is an honest answer rather than a placeholder — the surface shows the codes instead.",
  })
  name!: string | null;

  @ApiProperty({ nullable: true })
  sku!: string | null;

  @ApiProperty({ nullable: true, description: 'EAN, as the catalogue holds it' })
  ean!: string | null;

  @ApiProperty({ nullable: true, description: 'GTIN, as the catalogue holds it' })
  gtin!: string | null;

  @ApiProperty({
    description:
      'Units this line still requires: totalQuantity minus cancelledQuantity. The same definition the work list publishes as unitsToVerify, and the same one the close predicate uses.',
  })
  requiredQuantity!: number;

  @ApiProperty({
    description:
      'Units verified into the box. Never greater than requiredQuantity — over-packing is refused at the moment it happens, not clamped afterwards.',
  })
  verifiedQuantity!: number;

  @ApiProperty({
    nullable: true,
    description: "The parent product's first image, or null when the product has none",
  })
  imageUrl!: string | null;

  @ApiProperty({
    nullable: true,
    type: 'object',
    description: "The variant's distinguishing attributes (colour, size, …)",
  })
  attributes!: Record<string, string> | null;

  @ApiProperty({ nullable: true, description: 'Operator-authored bin/shelf code' })
  binCode!: string | null;

  @ApiProperty({
    type: [BenchPackingStepResponseDto],
    description:
      'Packing steps from the product card (#4371), variant overriding product. A scan of this line is ' +
      'refused `steps-pending` until every one is ticked. Empty when the product has none.',
  })
  packingSteps!: BenchPackingStepResponseDto[];

  @ApiProperty({ nullable: true, description: 'Display-only physical master data, in grams' })
  weightGrams!: number | null;

  @ApiProperty({ nullable: true, description: 'Display-only physical master data, in millimetres' })
  lengthMm!: number | null;

  @ApiProperty({ nullable: true })
  widthMm!: number | null;

  @ApiProperty({ nullable: true })
  heightMm!: number | null;
}

export class BenchPackerNoteResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() body!: string;
  @ApiProperty() authorUsername!: string;
  @ApiProperty() createdAt!: string;
}

export class BenchSalesSpaceResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null for the default sales space nobody has named.',
  })
  name!: string | null;
  @ApiProperty() color!: string;
}

/** The sales channel the order came from (#4367): its source connection. */
export class BenchShippingNoticeEntryResponseDto {
  @ApiProperty() connectionId!: string;
  @ApiProperty({ enum: ['source', 'mirror'] }) role!: 'source' | 'mirror';
  @ApiProperty({ description: 'pending | ok | rejected | retry | unsupported | awaiting-link | linked | not-linked' }) state!: string;
  @ApiProperty({ description: 'When this entry last changed (ISO 8601)' }) at!: string;
}

export class BenchChannelResponseDto {
  @ApiProperty() connectionId!: string;
  @ApiProperty({ description: "The connection's operator-given name, e.g. the shop's name" })
  name!: string;
  @ApiProperty({ description: "The connection's platform, for the chip's logo" })
  platformType!: string;
  @ApiProperty({
    type: BenchSalesSpaceResponseDto,
    nullable: true,
    description: 'The sales space of the connection (#4667); null when there is only one.',
  })
  salesSpace!: BenchSalesSpaceResponseDto | null;
}

/**
 * Who ships this box (#3958). Names, never ids: a packer has no edit action and
 * cannot read `GET /connections`, so an id would be a handle to nothing.
 */
export class BenchParcelRouteResponseDto {
  @ApiProperty({
    enum: FulfillmentProcessorKindValues,
    description:
      'How the delivery method is routed. `ol_managed_carrier` and `source_brokered` buy a label ' +
      'through OpenLinker; `omp_fulfilled` means the shop or marketplace ships it.',
  })
  processorKind!: FulfillmentProcessorKind;

  @ApiProperty({
    nullable: true,
    description:
      "The routed connection's operator-given name. Null on the default route, which names no " +
      'connection, and when the connection could not be read.',
  })
  processorName!: string | null;

  @ApiProperty({
    description:
      'True when an operator saved a rule for this delivery method; false when no rule exists and ' +
      'the route is the default (the shop ships it, because nobody chose otherwise).',
  })
  fromRule!: boolean;

  @ApiProperty({
    description:
      'False when the rule names a connection that is no longer active: a label route through a ' +
      'switched-off carrier buys nothing.',
  })
  processorAvailable!: boolean;

  @ApiProperty({
    nullable: true,
    description: "The source's own delivery-method label; null when the source reports none",
  })
  methodLabel!: string | null;
}

/**
 * The company's packing rules (#4394, ADR-045 amendment). The three values plus
 * one boolean; deliberately no connection id and none of the autoDispatch size,
 * weight or box, which a packer has no business reading.
 */
export class BenchPackingPolicyResponseDto {
  @ApiProperty({ enum: PackDoneCheckValues, description: 'What is checked before "Mark as done".' })
  doneCheck!: PackDoneCheck;

  @ApiProperty({ enum: PackAfterDoneValues, description: 'What the bench opens after "Mark as done".' })
  afterDone!: PackAfterDone;

  @ApiProperty({ enum: PackShelfValues, description: 'What a packer does when a product cannot be found.' })
  shelf!: PackShelf;

  @ApiProperty({
    description:
      'True when the label is bought as soon as the order is accepted (autoDispatch.enabled on the ' +
      'OMS connection), so the packer finds it already bought rather than buying it.',
  })
  labelAtAcceptance!: boolean;
}

export class BenchParcelResponseDto {
  @ApiProperty() workId!: string;

  @ApiProperty({ description: 'Optimistic token. Required on a reopen.' })
  version!: number;

  @ApiProperty({ description: 'The internal order id (`ol_order_...`)' })
  orderId!: string;

  @ApiProperty({ description: "The source's own order reference, or the internal id" })
  orderReference!: string;

  @ApiProperty({
    nullable: true,
    description:
      'The buyer name, as it will appear on the label this session may print. Null under OL_STORE_PII=false, which is an ordinary answer rather than a failure.',
  })
  buyerName!: string | null;

  @ApiProperty({ description: 'Which parcel of the order this is (1-based)' })
  parcelIndex!: number;

  @ApiProperty({ description: 'How many parcels the order has in all' })
  parcelTotal!: number;

  @ApiProperty({
    nullable: true,
    description:
      "The order's total, in the source's own currency — never the reporting-currency stamp. Reverses #2413's PII-minimization exclusion by explicit product decision (#3409).",
  })
  totalAmount!: number | null;

  @ApiProperty({ nullable: true })
  currency!: string | null;

  @ApiProperty({
    nullable: true,
    description: "The source's own delivery-method label; null when the source reports none",
  })
  carrierName!: string | null;

  @ApiProperty({
    type: BenchParcelRouteResponseDto,
    nullable: true,
    description:
      'Who ships this box, resolved from the order delivery method exactly as the label purchase ' +
      'resolves it (#3958). Null when it could not be resolved, which is not "the shop ships it".',
  })
  route!: BenchParcelRouteResponseDto | null;

  @ApiProperty({
    type: BenchChannelResponseDto,
    nullable: true,
    description:
      'The sales channel this order came from (#4367). Null when the source connection is gone.',
  })
  channel!: BenchChannelResponseDto | null;

  @ApiProperty({
    type: [BenchShippingNoticeEntryResponseDto],
    description:
      'What each connection answered when OpenLinker told it the order shipped (#4383), the source channel ' +
      'first. Empty until something was relayed. No platform error text: a packer cannot act on it.',
  })
  channels!: BenchShippingNoticeEntryResponseDto[];

  @ApiProperty({
    description:
      'The order is a present (#4368): the bench shows a gift chip and a packing slip without prices. ' +
      'Not the free-item gift line.',
  })
  isGiftOrder!: boolean;

  @ApiProperty({
    type: BenchPackingPolicyResponseDto,
    description:
      "The company's packing rules for this box's OMS connection (#4394). The defaults when the " +
      'connection could not be read. The bench keeps what it read when the parcel opened.',
  })
  packingPolicy!: BenchPackingPolicyResponseDto;

  @ApiProperty({ nullable: true, description: 'The dispatch deadline' })
  dispatchByAt!: string | null;

  @ApiProperty({
    nullable: true,
    enum: BenchParcelRefusalValues,
    description:
      'Why this parcel must not be packed, or null when it may be. Derived from the SAME rule that colours the work list, so the two can never disagree. A work belonging to another executor answers 404 rather than appearing here.',
  })
  refusal!: string | null;

  @ApiProperty({ nullable: true, description: 'Why it is held, when it is held' })
  holdReason!: string | null;

  @ApiProperty({
    nullable: true,
    type: BenchSourceChangeResponseDto,
    description:
      'Set only while the box is held because the order source lowered a line after packing started (#3961). Null for every other parcel.',
  })
  sourceChange!: BenchSourceChangeResponseDto | null;

  @ApiProperty({
    nullable: true,
    description:
      'When the last verification shut the box, or null while it is open. There is no control that closes a parcel — it closes itself on the last verification.',
  })
  closedAt!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'The LAST verifier. Under roaming benches this may be someone who checked one item of five, so it is not a complete account of who handled the box.',
  })
  packedByUserId!: string | null;

  @ApiProperty({ nullable: true, description: "The packer's display name (#4372), or null when unknown" })
  packedByName!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "When this parcel's invoice was FIRST printed, or null if never. A reprint never moves it — the question is whether it was ever printed.",
  })
  @ApiProperty({
    nullable: true,
    description:
      'Who this parcel is assigned to, or null for the unassigned pool. A raw user id, like ' +
      'packedByUserId beside it.',
  })
  assignedToUserId!: string | null;

  invoicePrintedAt!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The label sibling of invoicePrintedAt. Same reading.',
  })
  labelPrintedAt!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'When the packing slip was first fetched for printing (#4369). Same reading as labelPrintedAt.',
  })
  slipPrintedAt!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'When an operator declared this parcel finished and off the bench, or null until that act. A distinct, later completion instant from closedAt.',
  })
  completedAt!: string | null;

  @ApiProperty({ type: [BenchParcelLineResponseDto] })
  lines!: BenchParcelLineResponseDto[];

  @ApiProperty({
    type: [BenchPackerNoteResponseDto],
    description:
      'Internal notes flagged "Show to packer" (D12), read only. Never an unflagged note, ' +
      'never a tag. An empty array is the ordinary case.',
  })
  packerNotes!: BenchPackerNoteResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The buyer's checkout note to the seller (#3538, D12), read only - a deliberate disclosure to the " +
      'packer role. null when there is no text to show: the buyer left none, the source could not say, or ' +
      'the deployment stores no note text (`OL_STORE_PII=false`). The order\'s note, shown on every parcel of a split order.',
  })
  buyerNote!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "When OpenLinker last saw the buyer's note change - the time it reached OpenLinker, not when the buyer typed it. null when never recorded.",
  })
  buyerNoteAt!: string | null;

  @ApiProperty({
    description:
      'Whether the order has a buyer note even when its text is not stored (`OL_STORE_PII=false`). A flag only, no content.',
  })
  hasBuyerNote!: boolean;

  @ApiProperty({
    nullable: true,
    description:
      'When THIS parcel\'s buyer note was first acknowledged at the bench, or null. Per parcel; never blocks scanning.',
  })
  buyerNoteAcknowledgedAt!: string | null;

  @ApiProperty({ nullable: true, description: 'Who acknowledged it - a raw user id, like packedByUserId.' })
  buyerNoteAcknowledgedByUserId!: string | null;

  @ApiProperty({
    type: () => [BenchSiblingBuyerNoteAcknowledgementResponseDto],
    description:
      "The acknowledgements of the order's OTHER parcels (#3538), for a split order. Only acknowledged siblings appear.",
  })
  otherParcelBuyerNoteAcknowledgements!: BenchSiblingBuyerNoteAcknowledgementResponseDto[];
}

export class BenchSiblingBuyerNoteAcknowledgementResponseDto {
  @ApiProperty() workId!: string;

  @ApiProperty({ description: '1-based parcel index, the same numbering parcelIndex uses.' })
  parcelIndex!: number;

  @ApiProperty() acknowledgedAt!: string;

  @ApiProperty({ nullable: true }) acknowledgedByUserId!: string | null;
}

export class BenchBuyerNoteAcknowledgementResultResponseDto {
  @ApiProperty({
    enum: ['acknowledged', 'already-acknowledged', 'refused'],
    description:
      'already-acknowledged is an ordinary replay: the first acknowledgement is kept. refused: nothing was recorded.',
  })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: BenchBuyerNoteAcknowledgementRefusalValues })
  reason!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}

export class BenchSourceChangeTakenOutResultResponseDto {
  @ApiProperty({
    enum: ['taken-out', 'refused'],
    description:
      'taken-out: the surplus scans of that line were voided and the order re-checked. refused: nothing was recorded.',
  })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: BenchSourceChangeTakenOutRefusalValues })
  reason!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}

export class BenchVerificationResultResponseDto {
  @ApiProperty({
    enum: ['verified', 'deduplicated', 'refused'],
    description:
      'verified: recorded. deduplicated: this exact gesture was already recorded — one physical action offered twice, and nothing changed. refused: nothing was recorded.',
  })
  outcome!: string;

  @ApiProperty({
    nullable: true,
    enum: ParcelVerificationRefusalValues,
    description: 'Why the unit was turned away. Null on any other outcome.',
  })
  reason!: string | null;

  @ApiProperty({
    type: BenchParcelResponseDto,
    description: 'The parcel as it now stands — returned on every outcome, including a refusal.',
  })
  parcel!: BenchParcelResponseDto;
}

export class BenchReopenResultResponseDto {
  @ApiProperty({ enum: ['reopened', 'refused'] })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: ParcelReopenRefusalValues })
  reason!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}

export class BenchClaimResultResponseDto {
  @ApiProperty({ enum: ['claimed', 'refused'] })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: BenchClaimRefusalValues })
  reason!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}

export class BenchClaimNextResultResponseDto {
  @ApiProperty({ enum: ['claimed', 'nothing-to-claim', 'refused'] })
  outcome!: string;

  @ApiProperty({
    nullable: true,
    type: BenchParcelResponseDto,
    description: 'Null on anything but `claimed`',
  })
  parcel!: BenchParcelResponseDto | null;

  @ApiProperty({
    nullable: true,
    enum: BenchClaimRefusalValues,
    description:
      'Why the claim was refused. Non-null only on `refused`, which means a parcel WAS found ' +
      'and lost between the read and the write — a different fact from `nothing-to-claim`, ' +
      'which means the queue itself was empty.',
  })
  reason!: string | null;
}

export class BenchActivityEntryResponseDto {
  @ApiProperty() workLineId!: string;

  @ApiProperty({
    nullable: true,
    description: 'The product name, or null when the variant is not in the catalogue',
  })
  name!: string | null;

  @ApiProperty({ enum: ['verified', 'undone', 'step-ticked'] })
  kind!: string;

  @ApiProperty({ description: "The instant THIS entry reports" })
  at!: string;

  @ApiProperty({ nullable: true })
  byUserId!: string | null;

  @ApiProperty({ nullable: true, description: 'step-ticked only (#4371): the ticked step text' })
  detail!: string | null;
}

export class BenchPresenceViewerResponseDto {
  @ApiProperty({
    description:
      'The other packer\'s name, MASKED by the same rule the Assign Packing Work board masks a buyer name with — "Anna Kowalska" reads "A. Kowalska". A single-token account name passes through whole, having no surname to keep. This is the only field: no user id, no username, no email, no role.',
  })
  displayName!: string;
}

export class BenchPresenceResponseDto {
  @ApiProperty({
    description:
      'Whether anyone OTHER than the caller has this parcel open right now — exactly `others.length > 0`. Advisory only: this never gates a write, only warns.',
  })
  collision!: boolean;

  @ApiProperty({
    type: [BenchPresenceViewerResponseDto],
    description:
      'Everyone else who has it open, most recently seen first, NEVER including the caller. An EMPTY array means "nobody else" and is a first-class answer — a failed read answers a non-2xx instead, because "nobody else is in this box" is a reassurance a failed read has no standing to give.',
  })
  others!: BenchPresenceViewerResponseDto[];
}

export class BenchCompleteResultResponseDto {
  @ApiProperty({ enum: ['completed', 'refused'] })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: BenchCompletionRefusalValues })
  reason!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}

export class BenchUndoCompletionResultResponseDto {
  @ApiProperty({ enum: ['undone', 'refused'] })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: BenchUndoCompletionRefusalValues })
  reason!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}

export class BenchUndoResultResponseDto {
  @ApiProperty({ enum: ['voided', 'refused'] })
  outcome!: string;

  @ApiProperty({ nullable: true, enum: ParcelUndoRefusalValues })
  reason!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Which line the undone scan belonged to. Null on any outcome but `voided`.',
  })
  workLineId!: string | null;

  @ApiProperty({ type: BenchParcelResponseDto })
  parcel!: BenchParcelResponseDto;
}
