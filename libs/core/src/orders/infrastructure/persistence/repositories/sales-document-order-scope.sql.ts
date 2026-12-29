/**
 * Sales-document order scope SQL (#4488, #4489)
 *
 * The SQL fragments the re-evaluation job, the rule preview, the order check
 * and the market waiting count share, so the four answer one question in one
 * way. Every fragment assumes the `order_records` alias `rec`.
 *
 * @module libs/core/src/orders/infrastructure/persistence/repositories
 */

/**
 * The DELIVERY country the rule engine routes on (#2518, ADR-066), upper-cased,
 * `NULL` when the snapshot carries none or a blank one. Read off the snapshot,
 * never the denormalised `shippingCountry` column, because that is what
 * `toOrderFacts` and the gate's facts mapper read: an older row whose column
 * was never back-filled, or an order whose address was edited, would otherwise
 * be selected by one reader and not by the other.
 */
export const SALES_DOCUMENT_ROUTING_COUNTRY_SQL = `NULLIF(upper(btrim(rec."orderSnapshot"#>>'{shippingAddress,country}')), '')`;

/**
 * The window and keyset instant. The rule engine compares a rule's dates with
 * the SOURCE's instant (`salesDocumentPlacedAt`: `placedAt`, else the
 * snapshot's `createdAt`), which this column-only expression does not read for
 * an order with no `placedAt`. That is safe as a pre-filter because OpenLinker
 * stores a row after the source created the order, so this instant is never
 * earlier: the SQL window is a superset, and the engine still decides on the
 * source instant, identically for the gate, the job, the preview and the check.
 */
export const SALES_DOCUMENT_PLACED_AT_SQL = 'COALESCE(rec."placedAt", rec."createdAt")';

/**
 * {@link SALES_DOCUMENT_PLACED_AT_SQL} as an exact UTC string with microseconds,
 * for a keyset cursor. A JS `Date` keeps milliseconds only, and a column written
 * by `now()` carries microseconds, so a cursor carried as a `Date` would re-read
 * the boundary row (ascending) or skip its same-millisecond neighbours
 * (descending). Compare it back with `CAST(:param AS timestamptz)`.
 */
export const SALES_DOCUMENT_PLACED_AT_KEY_SQL = `to_char(${SALES_DOCUMENT_PLACED_AT_SQL} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * A record that blocks a second originating document, read per table exactly
 * as `InvoiceRecord.blocksIssuanceElsewhere` / `FiscalRegistrationRecord.
 * blocksFurtherRegistration`: only a `failed` record whose provider DEFINITELY
 * created nothing (`rejected`) leaves the order free; an `in-doubt` failure
 * may be a real document, so it is not waiting either.
 */
const BLOCKS_ISSUANCE = (alias: string): string =>
  `(${alias}."status" <> 'failed' OR ${alias}."failureMode" IS DISTINCT FROM 'rejected')`;

/** The order holds a document, or one that may exist or is in flight. */
export const HAS_SALES_DOCUMENT_SQL = `(EXISTS (SELECT 1 FROM "invoice_records" ir
    WHERE ir."orderId" = rec."internalOrderId" AND ${BLOCKS_ISSUANCE('ir')})
  OR EXISTS (SELECT 1 FROM "fiscal_registration_records" fr
    WHERE fr."orderId" = rec."internalOrderId" AND ${BLOCKS_ISSUANCE('fr')}))`;

/** Still waiting for a document: none that blocks issuance, and not cancelled. */
export const WAITING_FOR_SALES_DOCUMENT_SQL = `(NOT ${HAS_SALES_DOCUMENT_SQL} AND rec."cancelledAt" IS NULL)`;
