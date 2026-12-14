/**
 * eparagony.pl Adapter Constants
 *
 * Wire-level constants shared by the HTTP client, the factory and the adapters:
 * hosts, the mandatory API-version marker, the OAuth scope set OL is actually
 * granted, the outbound User-Agent, and the neutral provider identity stamped on
 * every `RegisterTransactionResult`.
 *
 * @module libs/integrations/eparagony/src
 */

/**
 * Neutral provider identity written to `RegisterTransactionResult.providerType`
 * and persisted verbatim by core. Matches the manifest `platformType` so an
 * operator surface can correlate a record with its connection without a lookup
 * table.
 */
export const EPARAGONY_PROVIDER_TYPE = 'eparagony';

/** Registry adapter key (#575). */
export const EPARAGONY_ADAPTER_KEY = 'eparagony.documents.v3';

/** Short brand label used as the prefix on operator-facing validation errors. */
export const EPARAGONY_BRAND = 'eparagony.pl';

/**
 * Value of the mandatory `X-Api-Version` header. The vendor documents it as
 * required on every call; live probing found it is NOT enforced on GETs, but the
 * documented contract is what we send - a server that starts enforcing it must
 * not break us.
 */
export const EPARAGONY_API_VERSION = '3';

/**
 * Non-generic `User-Agent`. The vendor rejects generic library agents
 * (`curl/7.64.1`) at the firewall, so this must stay identifying.
 */
export const EPARAGONY_USER_AGENT =
  'OpenLinker/1.0 (+https://github.com/openlinker-project/openlinker)';

/**
 * OAuth scopes requested at token issuance.
 *
 * DELIBERATELY NOT REQUESTED: `document_get_jws` and `report_fiscal_get`. Both
 * are refused for OL's client, and the token endpoint fails the WHOLE request
 * when an ungranted scope is asked for - so requesting them would break every
 * call, not merely the two endpoints they unlock. `document_action_get` is also
 * omitted: the document-actions read has no neutral counterpart in
 * `FiscalizationPort`.
 *
 * `document_create` covers `POST /documents` and (together with `ecommerce`) the
 * document status read. `printer_get` is NOT here (#4459): no adapter reads a
 * printer, and a client refused it would otherwise have every document call fail
 * at token issuance. Only the connection tester asks for it, and only when the
 * connection names a fiscal device ({@link EPARAGONY_PRINTER_SCOPE}).
 */
export const EPARAGONY_SCOPES = ['document_create', 'ecommerce'] as const;

/** Scope for `GET /printers/{nr}/status`, the connection tester's device read. */
export const EPARAGONY_PRINTER_SCOPE = 'printer_get';

export const EPARAGONY_SCOPE_PARAM = EPARAGONY_SCOPES.join(' ');

/**
 * Hard ceiling on the wall-clock a single `registerTransaction` may consume.
 *
 * FISCAL SAFETY - core's `FiscalRegistrationService` holds an in-flight lease
 * that it documents as strictly exceeding the longest supported provider
 * round-trip (its `MAX_SUPPORTED_PROVIDER_TIMEOUT_MS`, 120 s). Overrunning that
 * would let an expired lease be re-claimed while this call is still in flight
 * and register one sale twice. The value is mirrored here rather than imported
 * because core exports it from a service module, not from its barrel; the
 * headroom is deliberate.
 */
export const EPARAGONY_REGISTER_DEADLINE_MS = 110_000;

/**
 * Hard ceiling on the wall-clock a single `issueInvoice` may consume.
 *
 * The invoicing twin of {@link EPARAGONY_REGISTER_DEADLINE_MS}, and mirrored for
 * the same reason rather than shared with it by accident: core's `InvoiceService`
 * holds its own in-flight CAS lease whose documented invariant is that it must
 * strictly exceed the longest supported provider round-trip (its
 * `MAX_SUPPORTED_PROVIDER_TIMEOUT_MS`, 120 s). Overrunning that would let an
 * expired lease be re-claimed while this call is still in flight and issue one
 * sale's invoice twice. Both values are mirrored here rather than imported
 * because core exports them from service modules, not from its barrel.
 */
export const EPARAGONY_ISSUE_DEADLINE_MS = 110_000;

/**
 * How many characters of a receipt line name the fiscal printer behind
 * eparagony.pl compares (Dz.U. 2024 poz. 1654, § 2 pkt 1 and § 40 ust. 1: the
 * device binds a name to one VAT rate and keys it on its first 40 characters).
 *
 * Declared to core through `ReceiptLineNameBudget` so the delivery-line editor
 * can keep a name plus its rate suffix inside it; core itself holds no regime
 * number (ADR-026, ADR-046 shape). Also the cut the printer-name key applies.
 */
export const EPARAGONY_RECEIPT_LINE_NAME_MAX_LENGTH = 40;
