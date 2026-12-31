/**
 * Sales document by email to the buyer (#4768)
 *
 * When the order's channel cannot hold an issued sales document (its order
 * source has neither `OrderBillingDocumentUploader` nor
 * `OrderBillingDocumentLinker`), OpenLinker can email the document to the
 * buyer instead. Whether it does is decided here, in this order:
 *
 *  1. `config.documentEmailToBuyer` on the order-source connection, when it is
 *     `true` or `false`.
 *  2. Otherwise on, when the channel's order email reaches the buyer
 *     (`OrderEmailReachesBuyer`).
 *  3. Otherwise off.
 *
 * A channel that takes uploads never reads this setting: its documents go to
 * the marketplace order as before.
 *
 * @module libs/core/src/orders/domain/types
 */
import type { Connection } from '@openlinker/core/identifier-mapping';

/** Config key of the per-connection setting on `Connection.config`. */
export const DOCUMENT_EMAIL_TO_BUYER_CONFIG_KEY = 'documentEmailToBuyer';

type ConnectionConfig = Connection['config'];

/**
 * The connection's own choice, or `null` when it made none. Only a boolean is a
 * choice: a missing key, `null` (a cleared setting) and any other type read as
 * "no choice", and the write path refuses the other types.
 */
export function readDocumentEmailToBuyerSetting(
  config: ConnectionConfig | null | undefined
): boolean | null {
  const raw = config?.[DOCUMENT_EMAIL_TO_BUYER_CONFIG_KEY];
  return typeof raw === 'boolean' ? raw : null;
}

/** The key is present but neither a boolean nor `null`: a value the reader would ignore. */
export function isPresentButInvalidDocumentEmailToBuyer(
  config: ConnectionConfig | null | undefined
): boolean {
  const raw = config?.[DOCUMENT_EMAIL_TO_BUYER_CONFIG_KEY];
  return raw != null && typeof raw !== 'boolean';
}

/** Whether a document the channel cannot hold goes to the buyer by email; see the module header. */
export function isDocumentEmailToBuyerOn(input: {
  config: ConnectionConfig | null | undefined;
  orderEmailReachesBuyer: boolean;
}): boolean {
  return readDocumentEmailToBuyerSetting(input.config) ?? input.orderEmailReachesBuyer;
}
