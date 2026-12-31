/**
 * Pack-bench work-list boundary schema (#2416, `W3b-3`)
 *
 * ## `.nullish()`, never `.optional()` (#939)
 *
 * OpenLinker serialises an absent optional as JSON `null`, so `.optional()` on a
 * nullable field makes the WHOLE surrounding object fail to parse the moment the
 * backend reports "not set" — the row vanishes rather than reading empty. On
 * this surface that means a parcel disappearing from a packer's queue because
 * its buyer name was not stored, which is the worst failure the boundary can
 * have. Every nullable field below is `.nullish()` and normalised to `null`.
 *
 * @module apps/web/src/features/bench/api
 */
import { z } from 'zod';

import { benchChannelSchema } from './bench-parcel.schema';

import type { BenchScanClassification, BenchScanKind, BenchWorkList } from './bench-work.types';

const nullableString = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

export const benchWorkSchema = z.object({
  workId: z.string(),
  version: z.number(),
  orderId: z.string(),
  orderReference: z.string(),
  buyerName: nullableString,
  dispatchByAt: nullableString,
  parcelIndex: z.number(),
  parcelTotal: z.number(),
  lineCount: z.number(),
  channel: benchChannelSchema,
  isGiftOrder: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  // Defaulted, like every other additive field on this read: a response from
  // an API that predates the item list renders a row with no products rather
  // than failing the whole rail.
  items: z
    .array(
      z.object({
        name: z.string().nullish().transform((value) => value ?? null),
        quantity: z.number(),
        imageUrl: z.string().nullish().transform((value) => value ?? null),
      })
    )
    .nullish()
    .transform((value) => value ?? []),
  giftUnits: z.number().optional(),
  unitsToVerify: z.number(),
  // See the types module: never `z.enum`.
  state: z.string(),
  holdReason: nullableString,
  holdPlacedAt: nullableString,
  expeditedAt: nullableString,
  supportedActions: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? []),
  // #3341 — a server-owned, viewer-relative vocabulary. Plain string, never
  // `z.enum`, for the same reason `state` is: an unrecognised value degrades in
  // the copy layer rather than failing the whole row's parse.
  assignmentState: z.string(),
  claimable: z.boolean(),
  // Staff-only, and absent until the API carries it (#4373).
  assignedToUserId: z.string().nullable().optional(),
  completedAt: nullableString,
  // #3539. Defaulted: an API that predates the buyer note reads "no note" and
  // the row still renders.
  hasBuyerNote: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
  buyerNoteAcknowledgedAt: nullableString,
});

export const benchRoutingReadinessSchema = z.object({
  ready: z.boolean(),
  reason: nullableString,
});

export const benchWorkListSchema = z.object({
  works: z
    .array(benchWorkSchema)
    .nullish()
    .transform((value) => value ?? []),
  executorName: nullableString,
  routing: benchRoutingReadinessSchema,
  total: z.number(),
});

export function parseBenchWorkList(payload: unknown): BenchWorkList {
  return benchWorkListSchema.parse(payload);
}

const benchScanClassificationSchema = z.object({
  // An unrecognised value reads as `unknown`: the safe answer is the one that
  // claims nothing about the code.
  kind: z
    .string()
    .nullish()
    .transform((value): BenchScanKind =>
      value === 'waybill' || value === 'product' || value === 'other-sales-space' ? value : 'unknown'
    ),
  productName: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});

export function parseBenchScanClassification(payload: unknown): BenchScanClassification {
  return benchScanClassificationSchema.parse(payload);
}
