/**
 * Bench documents response DTOs (#2418, `W3b-5`, spec § 2.6)
 *
 * What goes INSIDE the box, and what goes ON it — the organising distinction of
 * this surface, because it is the thing a packer has to get right.
 *
 * The invoice and the label are separate objects with separate states on
 * purpose: a missing document does not stop a box shipping (D17), and a missing
 * label stops it absolutely (F4). Folding them into one status would make the
 * one state this surface exists for indistinguishable from a warning.
 *
 * @module apps/api/src/bench/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';

import { ShipmentParcelResponseDto } from '../../../shipping/http/dto/shipment-response.dto';

import {
  BenchLabelVoidStateValues,
  type BenchLabelVoidState,
} from '../../application/types/bench-label.types';

export class BenchInvoiceResponseDto {
  @ApiProperty({
    enum: ['ready', 'link', 'issued-not-printable', 'missing'],
    description:
      'ready: issued, and the provider can produce something printable. link: issued, nothing to render, but the authority gives the document a public link (see verificationUrl). issued-not-printable: the document exists but only as machine-readable source, so there is nothing to fold into the box. missing: never issued — see blockReason.',
  })
  state!: string;

  @ApiProperty({ nullable: true, description: 'Null when nothing was issued' })
  invoiceId!: string | null;

  @ApiProperty({ nullable: true })
  documentNumber!: string | null;

  @ApiProperty({ nullable: true })
  issuedAt!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Set only when state is link: the authority\'s public verification link.',
  })
  verificationUrl!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "Why no document was issued, in the sales-document vocabulary the rest of the product already uses (#2100). Null when nothing recorded a reason — itself an answer, rather than something to invent one for. Packing is NEVER refused because of this.",
  })
  blockReason!: string | null;

  @ApiProperty({ nullable: true, description: 'The routing half of the same answer' })
  unresolvedReason!: string | null;
}

export class BenchLabelPickupPointDto {
  @ApiProperty() id!: string;

  @ApiProperty({ description: "The shipment's own method (`paczkomat` | `pickup`), which decides the word for the point." })
  method!: string;
}

export class BenchLabelResponseDto {
  @ApiProperty({
    enum: ['ready', 'unavailable', 'none', 'pending', 'voided'],
    description:
      'ready: a label exists and can be printed. unavailable: the box is packed and cannot go out. none: no shipment for this parcel yet. pending: the label has not arrived yet, auto-dispatch is buying it. voided: the newest label was cancelled and nothing replaced it.',
  })
  state!: string;

  @ApiProperty({
    nullable: true,
    enum: ['awaiting-purchase', 'purchasing'],
    description: 'Only for state pending: whether the purchase has started.',
  })
  phase!: string | null;

  @ApiProperty({
    nullable: true,
    enum: ['confirmed', 'in-doubt'],
    description:
      'Only for state voided: in-doubt when the carrier did not confirm the void, so the old label may still be live.',
  })
  voidState!: string | null;

  @ApiProperty({ nullable: true })
  shipmentId!: string | null;

  @ApiProperty({ nullable: true })
  carrier!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The shipping connection behind the label. Not secret; lets the chip carry its dot.',
  })
  carrierConnectionId!: string | null;

  @ApiProperty({ nullable: true })
  carrierPlatformType!: string | null;

  @ApiProperty({ nullable: true })
  trackingNumber!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "The carrier's own short code. Never redacted — it is a discriminator, not prose.",
  })
  providerCode!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "The carrier's own words. Null for a caller without shipments:write, because the raw rejection text may embed address fragments — the same redaction ShipmentResponseDto applies.",
  })
  carrierMessage!: string | null;

  @ApiProperty({
    description:
      'Whether a reason exists that this caller may not see. Lets the surface say "hidden from your role" instead of "the carrier gave no reason", which for a packer would otherwise be false whenever a reason exists.',
  })
  carrierMessageRedacted!: boolean;

  @ApiProperty({
    type: BenchLabelPickupPointDto,
    nullable: true,
    description:
      'The pickup point the label was bought or asked for (ready, pending, unavailable); null for a door delivery. Lets the card name the point, and a `target_point` refusal say which point the carrier did not accept.',
  })
  pickupPoint!: BenchLabelPickupPointDto | null;

  @ApiProperty({ nullable: true })
  failedAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: () => ShipmentParcelResponseDto,
    description: 'Only for state ready: what the label was bought with. Null when it predates the stored parcel.',
  })
  parcel!: ShipmentParcelResponseDto | null;

  @ApiProperty({
    type: [String],
    description: 'Only for state ready: sizes the routed carrier accepts. Empty for a courier.',
  })
  parcelTemplates!: string[];
}

export class BenchFiscalArtefactSummaryResponseDto {
  @ApiProperty({
    enum: ['document', 'markup', 'code', 'link', 'text'],
    description: 'The form the artefact takes. The bench hands over a document or a link only.',
  })
  medium!: string;

  @ApiProperty({
    enum: ['print', 'display', 'send', 'retain'],
    description:
      "The adapter's HINT. Never evidence that anything was printed, shown or sent to the buyer.",
  })
  disposition!: string;

  @ApiProperty({ nullable: true })
  label!: string | null;

  @ApiProperty({ nullable: true })
  contentType!: string | null;
}

/**
 * One nullable shape for both kinds, so a client reads an explicit `null` for a
 * field that does not belong to the kind rather than an absent key (#939).
 */
export class BenchSalesDocumentResponseDto {
  @ApiProperty({ enum: ['invoice', 'fiscal-receipt'] })
  kind!: string;

  @ApiProperty() recordId!: string;

  @ApiProperty() connectionId!: string;

  @ApiProperty({
    nullable: true,
    description:
      "Receipts only: the registering connection's platformType, for a per-integration presentation. Null for an invoice, or when the connection could not be resolved.",
  })
  platformType!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      "The connection's own display name, so a packer (who cannot read the connections list) sees the same chip face. Null when it could not be read.",
  })
  connectionName!: string | null;

  @ApiProperty({
    description:
      "The status on this kind's own axis. Invoice: pending | issuing | issued | failed. Receipt: pending | registering | registered | failed.",
  })
  status!: string;

  @ApiProperty({
    nullable: true,
    enum: ['rejected', 'in-doubt'],
    description:
      'Null unless failed. A failed record with no mode means the same as in-doubt: OpenLinker does not know whether a document exists.',
  })
  failureMode!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'The number the document bears: the invoice number, or the receipt number.',
  })
  documentNumber!: string | null;

  @ApiProperty({ nullable: true })
  completedAt!: string | null;

  @ApiProperty({
    description:
      'Invoices only: issued AND the provider can render something to print. Always false for a receipt - read `artefacts`.',
  })
  printable!: boolean;

  @ApiProperty({
    nullable: true,
    description:
      "Invoices only: the authority's public verification link, present when the provider cannot render a document but can link to one a person prints from (#3648). Null otherwise.",
  })
  verificationUrl!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Invoices only: the authority-assigned number (the KSeF number). Null until the authority assigns one, and for a receipt. A document identifier, not personal data.',
  })
  clearanceReference!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    enum: ['not-applicable', 'pending-submission', 'submitted', 'cleared', 'accepted', 'rejected'],
    description:
      'Invoices only: where the authority clearance stands. not-applicable when no authority is involved. Null for a receipt.',
  })
  regulatoryStatus!: string | null;

  @ApiProperty({
    type: [BenchFiscalArtefactSummaryResponseDto],
    nullable: true,
    description:
      'Receipts only: what the registration produced, without its content. Null for an invoice or a receipt that has produced nothing yet; an empty list is a receipt registered with nothing attached.',
  })
  artefacts!: BenchFiscalArtefactSummaryResponseDto[] | null;
}

export class BenchReceiptLinkResponseDto {
  @ApiProperty({ description: "The provider's own link to the registered receipt" })
  url!: string;
}

export class BenchSlipResponseDto {
  @ApiProperty({
    enum: ['ready', 'none'],
    description:
      'The priceless packing slip (#4369): `ready` for a gift order, `none` otherwise. OpenLinker renders it ' +
      'itself, so there is no provider state beyond this.',
  })
  state!: 'ready' | 'none';
}

export class BenchDocumentsResponseDto {
  @ApiProperty() workId!: string;

  @ApiProperty({
    type: BenchInvoiceResponseDto,
    deprecated: true,
    description:
      'Deprecated since #3646: invoice-only, and reports every non-issued state as missing. Read `document`.',
  })
  invoice!: BenchInvoiceResponseDto;

  @ApiProperty({
    type: BenchSalesDocumentResponseDto,
    nullable: true,
    description: "The order's sales document of either kind, in any status. Null when there is none.",
  })
  document!: BenchSalesDocumentResponseDto | null;

  @ApiProperty({
    nullable: true,
    description:
      'The kind routing resolved for an order with no document. Null when there is a document, or routing has not decided.',
  })
  documentKind!: string | null;

  @ApiProperty({
    nullable: true,
    description:
      'Why there is no document (#2100 vocabulary). Null whenever a document exists - a reason left over from before it would contradict it. Packing is NEVER refused because of this.',
  })
  blockReason!: string | null;

  @ApiProperty({ nullable: true, description: 'The routing half of the same answer' })
  unresolvedReason!: string | null;

  @ApiProperty({ type: BenchLabelResponseDto, description: 'Goes ON the box' })
  label!: BenchLabelResponseDto;

  @ApiProperty({ type: BenchSlipResponseDto, description: 'Goes IN a gift box instead of the invoice' })
  slip!: BenchSlipResponseDto;
}

export class BenchUnlabelledParcelResponseDto {
  @ApiProperty() workId!: string;
  @ApiProperty() orderReference!: string;
  @ApiProperty() parcelIndex!: number;
  @ApiProperty() parcelTotal!: number;

  @ApiProperty({ nullable: true })
  closedAt!: string | null;

  @ApiProperty({ nullable: true })
  carrier!: string | null;

  @ApiProperty({
    nullable: true,
    description: "The carrier's own short code. The prose is never on this list, which two audiences read.",
  })
  providerCode!: string | null;
}

export class BenchUnlabelledParcelListResponseDto {
  @ApiProperty({ type: [BenchUnlabelledParcelResponseDto] })
  parcels!: BenchUnlabelledParcelResponseDto[];

  @ApiProperty({ description: 'How many unlabelled parcels this read found' })
  total!: number;

  @ApiProperty({ description: 'Whether the read hit its cap and there may be more' })
  truncated!: boolean;
}

/**
 * What `POST /bench/work/:workId/label` answers on success (#2729, D46).
 *
 * Only the shipment id: the bench reads the label itself through
 * `GET work/:workId/documents/label`, which is scoped to the same work. A
 * refusal is a 409 with a `reason`, never a body of this shape.
 */
export class BenchGenerateLabelResponseDto {
  @ApiProperty({ description: 'The shipment the new label belongs to.' })
  shipmentId!: string;
}

/**
 * Replace-label response (#3654). `cancelled-not-replaced` is a 2xx on purpose:
 * money and the carrier state DID change (the old label is void), so the bench
 * must read it as a result, not an error. With `voidState: 'in-doubt'` it may
 * have changed - which is still a result the bench must render, never an error
 * the client could read as "nothing happened".
 */
export class BenchReplaceLabelResponseDto {
  @ApiProperty({ enum: ['replaced', 'cancelled-not-replaced'] })
  outcome!: 'replaced' | 'cancelled-not-replaced';

  @ApiProperty()
  cancelledShipmentId!: string;

  @ApiProperty({ nullable: true, type: String })
  newShipmentId!: string | null;

  @ApiProperty({ description: 'The old label had already been dispatched when it was voided.' })
  cancelledAfterDispatch!: boolean;

  @ApiProperty({
    enum: BenchLabelVoidStateValues,
    description:
      'confirmed: the old label is void. in-doubt: the cancel failed at the carrier boundary, so ' +
      'whether the old label is void is unknown; no new label was bought. Always confirmed on ' +
      '`replaced`. Either way the old label must not be used.',
  })
  voidState!: BenchLabelVoidState;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The configured size used when only the weight was corrected ("keep the current size"); ' +
      'null when the request named a size or measured the box.',
  })
  keptTemplate!: string | null;
}
