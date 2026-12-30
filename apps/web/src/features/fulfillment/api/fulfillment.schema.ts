/**
 * Fulfilment-task projection schema (#2411)
 *
 * Parses `GET /fulfillment/works` at the boundary.
 *
 * ## `.nullish()`, never `.optional()` (#939)
 *
 * OpenLinker serialises an absent optional as JSON `null`, so `.optional()` on a
 * nullable field makes the whole surrounding object fail to parse the moment the
 * backend reports "not set" — the section vanishes rather than reading empty.
 * Every nullable field below is `.nullish()` and is normalised to `null`.
 *
 * ## No `z.enum` on the three server-owned vocabularies
 *
 * `status`, `requestStatus` and `supportedActions` are `z.string()`. A
 * `z.enum` here would mean that the day the backend adds a status, the whole
 * task object fails to parse and the panel reports "no fulfilment tasks" for an
 * order that has one — a false statement, and the worst possible direction for
 * a surface whose job is to explain why an order is held. Unrecognised values
 * degrade to their raw string in the copy layer instead.
 *
 * @module apps/web/src/features/fulfillment/api
 */
import { z } from 'zod';

import type { ShipmentStatus } from '../../shipments';
import type {
  FulfillmentTask,
  FulfillmentTaskPage,
  FulfillmentTaskShipment,
  RoutingDecisionStatus,
} from './fulfillment.types';

/** `null` for a nullish input; the value otherwise. */
const nullableString = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

/**
 * A variant's attributes. Nullish for an API that predates the field, and a
 * value that is not a string map degrades to `null` rather than failing the
 * whole task to parse — an attribute is a description, never a gate.
 */
const attributesSchema = z
  .record(z.string(), z.string())
  .nullish()
  .catch(null)
  .transform((value) => value ?? null);

export const fulfillmentTaskLineSchema = z.object({
  id: z.string(),
  orderLineId: z.string(),
  productVariantId: z.string(),
  // #3426 / #3096 — what the line's product card renders. All nullish: an API
  // that predates them sends nothing, and the card falls back to the variant id.
  productName: nullableString,
  sku: nullableString,
  ean: nullableString,
  imageUrl: nullableString,
  attributes: attributesSchema,
  totalQuantity: z.number(),
  fulfilledQuantity: z.number(),
  cancelledQuantity: z.number(),
});

export const fulfillmentTaskHoldSchema = z.object({
  id: z.string(),
  reason: z.string(),
  note: nullableString,
  placedAt: z.string(),
});

export const fulfillmentTaskSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  locationId: nullableString,
  deliveryMethod: nullableString,
  sourceConnectionId: nullableString,
  // #3401 — the human facts the assign board renders. Nullish, so the board
  // keeps parsing against an API that has not shipped them yet and falls back
  // to the work's own id rather than failing the whole read.
  orderReference: nullableString,
  // `buyerNameMasked`, not `buyerName`: the field says on the wire that the
  // value has been through `maskName` server-side, so no reader can mistake
  // it for the buyer's own name.
  buyerNameMasked: nullableString,
  dispatchByAt: nullableString,
  carrierName: nullableString,
  locationName: nullableString,
  assignedConnectionId: nullableString,
  assignedToUserId: nullableString,
  // #3424 — nullish, not `.optional()`: an API that predates the column
  // sends nothing, and an API that carries it sends `null` on an assigned
  // row. Both normalise to `null`, which the card reads as "render nothing"
  // — never as a zero-length wait, per the module docblock's `.nullish()`
  // rule.
  unassignedSince: nullableString,
  selfServeEligible: z.boolean(),
  status: z.string(),
  requestStatus: z.string(),
  assignmentAttempt: z.number(),
  cancellationReason: nullableString,
  externalWorkId: nullableString,
  acceptedAt: nullableString,
  cancelledAt: nullableString,
  /**
   * An ISO STRING, never a `Date` (#3247). The DTO declares `Date` because
   * that is what Nest serialises FROM; what arrives is a string, and a
   * `Date`-typed field holding one type-checks and then throws on
   * `.toLocaleString()`.
   */
  expeditedAt: nullableString,
  // #3096 (G02-3) — what the bench has done to the box and whether the channel
  // has been told. Nullish against an API that predates them. `parcelClosedAt`
  // alone keeps `undefined` distinct from `null`: it gates the bench rows, and
  // an API that does not send it must leave them ABSENT rather than have every
  // task read "Still open".
  parcelClosedAt: z.string().nullish(),
  packedByUserId: nullableString,
  completedAt: nullableString,
  channelNotifiedAt: nullableString,
  createdAt: z.string(),
  updatedAt: z.string(),
  lines: z
    .array(fulfillmentTaskLineSchema)
    .nullish()
    .transform((value) => value ?? []),
  activeHolds: z
    .array(fulfillmentTaskHoldSchema)
    .nullish()
    .transform((value) => value ?? []),
  supportedActions: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? []),
  version: z.number(),
});

export const fulfillmentTaskPageSchema = z.object({
  works: z
    .array(fulfillmentTaskSchema)
    .nullish()
    .transform((value) => value ?? []),
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
});

/**
 * `GET /fulfillment/works/:workId/shipments` (#3292).
 *
 * `status` is parsed as `z.string()`, never `z.enum(SHIPMENT_STATUS_VALUES)`:
 * the same reasoning as the module docblock's rule for the fulfilment-task
 * axes applies here too, one context over — a status this build does not yet
 * know must not fail the whole panel to parse. The cast to `ShipmentStatus`
 * is safe precisely because nothing branches exhaustively on it:
 * `ShipmentStatusBadge`'s `Record` lookup already falls back to `'neutral'`
 * for a value outside the union, so an unrecognised status degrades to a
 * plain badge rather than a runtime error.
 */
export const fulfillmentTaskShipmentSchema = z.object({
  id: z.string(),
  status: z.string().transform((value) => value as ShipmentStatus),
  carrier: nullableString,
  trackingNumber: nullableString,
  hasLabel: z.boolean(),
  createdAt: z.string(),
  dispatchedAt: nullableString,
  deliveredAt: nullableString,
});

export const fulfillmentTaskShipmentsSchema = z
  .array(fulfillmentTaskShipmentSchema)
  .nullish()
  .transform((value) => value ?? []);

export function parseFulfillmentTask(payload: unknown): FulfillmentTask {
  return fulfillmentTaskSchema.parse(payload);
}

export function parseFulfillmentTaskShipments(payload: unknown): FulfillmentTaskShipment[] {
  return fulfillmentTaskShipmentsSchema.parse(payload);
}

export function parseFulfillmentTaskPage(payload: unknown): FulfillmentTaskPage {
  return fulfillmentTaskPageSchema.parse(payload);
}

/** `GET /orders/:id/routing-decision` (#2731). Vocabularies stay strings (see the types docblock). */
export const routingDecisionStatusSchema = z.object({
  decisionId: z.string(),
  state: z.string(),
  routerConnectionId: z.string(),
  createdAt: z.string(),
  ageMs: z.number(),
  ttlMs: z.number(),
  strandedSince: nullableString,
  abandonReason: nullableString,
  terminalisedAt: nullableString,
});

export function parseRoutingDecisionStatus(payload: unknown): RoutingDecisionStatus {
  return routingDecisionStatusSchema.parse(payload);
}
