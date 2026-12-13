/**
 * Resolve Category Stream Wire Types (#2209, epic #2205)
 *
 * Framing vocabulary for `POST /listings/connections/:id/categories/resolve-stream`,
 * the NDJSON sibling of the batch route. The request body is
 * `ResolveCategoryBatchRequestDto` verbatim - only the delivery differs - so
 * this file owns the *response* side only: the content type, the transport-only
 * keep-alive line, and the Swagger schema for one line of the body.
 *
 * The keep-alive line lives here and not in `@openlinker/core/listings` on
 * purpose: it carries no resolution outcome and exists solely because a long
 * quiet period on a chunked HTTP response is indistinguishable from a dead
 * socket. An in-process consumer of `resolveCategoriesStream` has no such
 * problem and must not have to know the kind exists.
 *
 * @module apps/api/src/listings/http/dto
 * @see {@link ResolveCategoryBatchRequestDto} for the shared request shape
 */
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';

import type { EanCategoryMatchStreamEvent } from '@openlinker/core/listings';
import {
  EanCategoryMatchStreamCompletionValues,
  EanMatchMethodValues,
} from '@openlinker/core/listings';

/** NDJSON: one complete JSON value per line, no enclosing array. */
export const RESOLVE_CATEGORY_STREAM_CONTENT_TYPE = 'application/x-ndjson';

/**
 * Liveness filler emitted while the resolver is quiet (an Allegro `Retry-After`
 * backoff can hold a chunk for 30 s or more). Its own `kind` keeps it outside
 * the core `EanCategoryMatchStreamEventKindValues` union, so a client that
 * switches on the discriminant drops it instead of counting it as a resolved
 * variant - the one property that makes the line safe to inject anywhere. That
 * separation is what `scripts/check-resolve-stream-mirror.mjs` pins: a new core
 * event kind has to reach the client, and this one must never be mistaken for
 * one.
 */
export interface ResolveCategoryStreamKeepAliveLine {
  kind: 'keep-alive';
}

export const RESOLVE_CATEGORY_STREAM_KEEP_ALIVE_LINE: ResolveCategoryStreamKeepAliveLine = {
  kind: 'keep-alive',
};

/**
 * Quiet period after which a keep-alive line is emitted. Well under the SPA's
 * 30 s request timeout (`apps/web/src/app/api/api-client.ts`), so a stalled
 * resolver still proves the response alive before the client gives up on it.
 */
export const RESOLVE_CATEGORY_STREAM_KEEP_ALIVE_INTERVAL_MS = 10_000;

/** One line of the NDJSON body. */
export type ResolveCategoryStreamLine =
  | EanCategoryMatchStreamEvent
  | ResolveCategoryStreamKeepAliveLine;

/**
 * Swagger schema for a single line. A streamed body cannot be described as one
 * response object in OpenAPI, so the schema documents the line shape and the
 * operation description explains the framing - same pragmatic split as
 * `findProductsByBarcodeResponseSchema` uses for a discriminated union.
 */
export const resolveCategoryStreamLineSchema: SchemaObject = {
  discriminator: { propertyName: 'kind' },
  oneOf: [
    {
      type: 'object',
      description: "One variant's resolution outcome; at most one per input item.",
      properties: {
        kind: { type: 'string', enum: ['result'] },
        variantId: { type: 'string' },
        // Spelled out rather than left as a free-form object: `result.kind` is
        // the discriminant a client branches its Review row on, so an opaque
        // `additionalProperties: true` hides the one field the docs exist for.
        result: {
          discriminator: { propertyName: 'kind' },
          oneOf: [
            {
              type: 'object',
              description: 'Category resolved, by catalogue match or configured mapping.',
              properties: {
                kind: { type: 'string', enum: ['matched'] },
                allegroCategoryId: { type: 'string' },
                // Empty on the configured-mapping path: there is no catalogue
                // card, the offer self-links by barcode at build time.
                productCardId: { type: 'string' },
                method: { type: 'string', enum: [...EanMatchMethodValues] },
                mappingAgrees: {
                  type: 'boolean',
                  enum: [true],
                  description:
                    'Present on a catalogue match whose card sits in the category the ' +
                    "operator's mapping names (#3994). Absent means not compared.",
                },
                overriddenCard: {
                  type: 'object',
                  description:
                    "A catalogue card matched the EAN in a different category than the operator's " +
                    'mapping, so the mapping was used and the card is not linked (#3994).',
                  properties: {
                    allegroCategoryId: { type: 'string' },
                    productCardId: { type: 'string' },
                  },
                  required: ['allegroCategoryId', 'productCardId'],
                },
              },
              required: ['kind', 'allegroCategoryId', 'productCardId'],
            },
            {
              type: 'object',
              description: 'Several catalogue candidates; the operator picks one.',
              properties: {
                kind: { type: 'string', enum: ['multi-match'] },
                candidates: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      allegroCategoryId: { type: 'string' },
                      productCardId: { type: 'string' },
                      name: { type: 'string' },
                    },
                    required: ['allegroCategoryId', 'productCardId'],
                  },
                },
              },
              required: ['kind', 'candidates'],
            },
            {
              type: 'object',
              description: 'The variant carries no EAN, so nothing was looked up.',
              properties: { kind: { type: 'string', enum: ['no-ean'] } },
              required: ['kind'],
            },
            {
              type: 'object',
              description: 'Nothing matched; the operator selects the category manually.',
              properties: { kind: { type: 'string', enum: ['no-match'] } },
              required: ['kind'],
            },
            {
              type: 'object',
              description:
                'The marketplace could not be asked (error or timeout), so nothing is ' +
                'known about its catalogue. Never cached; a later run asks again.',
              properties: { kind: { type: 'string', enum: ['unavailable'] } },
              required: ['kind'],
            },
          ],
        },
      },
      required: ['kind', 'variantId', 'result'],
    },
    {
      type: 'object',
      description:
        'Terminal line, always present exactly once and always last. `completion` ' +
        'distinguishes a finished run from one the client aborted or one that threw ' +
        'mid-stream, which the HTTP status can no longer express once the first line ' +
        'has been written.',
      properties: {
        kind: { type: 'string', enum: ['done'] },
        resolvedCount: { type: 'integer' },
        unresolvedCount: { type: 'integer' },
        completion: { type: 'string', enum: [...EanCategoryMatchStreamCompletionValues] },
        catalogueLookupPerformed: {
          type: 'boolean',
          description:
            'Whether a catalogue was actually consulted. `false` means the ' +
            'destination had no EAN matcher of its own and could borrow none, so ' +
            'every `no-match` on this run carries no information and must not be ' +
            'read as "this variant has no category".',
        },
      },
      required: [
        'kind',
        'resolvedCount',
        'unresolvedCount',
        'completion',
        'catalogueLookupPerformed',
      ],
    },
    {
      type: 'object',
      description: 'Liveness filler. Carries no data; ignore it.',
      properties: { kind: { type: 'string', enum: ['keep-alive'] } },
      required: ['kind'],
    },
  ],
};
