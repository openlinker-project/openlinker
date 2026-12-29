#!/usr/bin/env node
/**
 * check-architecture-gates
 *
 * The async-work-layer ADRs (048-051, epic #2162) are mostly decisions NOT to
 * build something, each carrying a named reversal gate: "build it when X is
 * observed". A gate that lives only in prose is never checked — the standard
 * failure mode of an architecture document. This script (#2169) makes the
 * mechanically-countable gates executable, so crossing one fails `pnpm lint`
 * with a message naming the ADR, the threshold, and the decision to revisit.
 *
 * Three rules:
 *
 *   - `gate-markers`  — every inline reversal gate in ADR-048+ must be
 *     classified `(countable)` or `(prose-only)`. Two formats are accepted:
 *       inline:  `*Reversal gate (countable):* …`   (ADR-049/050/051)
 *       block:   a `**Reversal gates**` section whose bullets are
 *                `- *Countable*:` / `- *Prose-only*:` (ADR-048) — the block
 *                heading is recognised and skipped; its bullets are already
 *                classified by construction.
 *     ADRs below 048 predate the convention and are deliberately NOT
 *     retrofitted (#2169 scope) — see MARKER_CONVENTION_STARTS_AT.
 *
 *   - `config-knobs`  — the per-connection config-coercion helper count
 *     (the `parseTriggerModel` pattern: an untrusted `Connection.config`
 *     value coerced by a pure `read*`/`parse*` helper in a domain
 *     `*.types.ts`). Four exist today. At the FIFTH, the #1032
 *     rules/automation-engine cut said to reconsider a shared per-connection
 *     rules model (epic #2162 § Out of scope) — so the threshold fails the
 *     build with that message. Discovery is the CONJUNCTION of the
 *     `Connection.config` breadcrumb AND an exported `read*`/`parse*`
 *     helper (function or arrow const): the breadcrumb alone matches two non-knobs
 *     (`connection.types.ts` defines the config type; `resolve-concurrency.types.ts`
 *     mentions a key in a doc comment). Do NOT "correct" the count with
 *     `config.rateLimit`: it is a typed `ConnectionRateLimit` field consumed
 *     as `connection.config.rateLimit ?? metadata.defaultRateLimit` — a
 *     structured schema field, not an untrusted-JSONB coercion knob. The gate
 *     counts the PATTERN, not every config key.
 *
 *   - `ladder-rungs`  — the master capability ladder (ADR-048): rung
 *     sub-capabilities under `libs/core/src/products/domain/ports/capabilities/`.
 *     One exists today (`ModifiedProductLister`). ADR-048's countable gate:
 *     "a third rung appearing is the signal to revisit whether the ladder
 *     should be a single negotiated capability instead."
 *
 * Deferred gates, named so they are found here first (each `(countable)`
 * marker without a rule below is one of these):
 *   - ADR-049 D2 (second independent consumer per stream) — countable only
 *     once the ADR-049 D7 registration-time event catalog exists; there is no
 *     subscriber registry to count today.
 *   - ADR-049 D7 (`events` gains compile-time producer deps) — countable by
 *     grepping `libs/core/src/events/**` for `@openlinker/core/{orders,products,
 *     listings,invoicing,…}` imports. Note `check-cross-context-imports.mjs`
 *     does NOT cover this: it constrains how a cross-context import looks,
 *     not whether events imports a producing context at all.
 *   - ADR-048 (enqueue site without a declared budget/ceiling) — needs its
 *     own structural-detection design.
 *   - ADR-050 D1 (lane assignment) — still blocked on Wave 3 (#2278) creating
 *     the registry to count.
 *   - ADR-051 D6 (role coverage) — the RUNTIME half already ships as
 *     `SyncJobHandlerRegistry.assertFullLaneCoverage()` (#2278), which #2279's
 *     role vocabulary (`apps/worker/src/roles/worker-role.types.ts`) reuses
 *     rather than duplicating. What is missing HERE is the STATIC half —
 *     mapping every registered jobType to a role without booting — which a
 *     single process cannot assert about a fleet. Owned by #2169.
 *
 * Run from `pnpm lint` via `pnpm check:invariants`.
 *
 * Usage:
 *   node scripts/check-architecture-gates.mjs
 *   node scripts/check-architecture-gates.mjs --self-check
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Anchored to this file, never to `process.cwd()` (#2792). `readdirSync`
 * against `ADR_DIR` threw `ENOENT` from any CWD other than the repo root,
 * which propagated out of `checkGateMarkers` as an uncaught error rather
 * than a diagnosable failure — the `check-stream-writes.mjs` fix, applied
 * here for the same reason.
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ADR_DIR = 'docs/architecture/adrs';
const CORE_SRC = 'libs/core/src';
const RUNG_DIR = 'libs/core/src/products/domain/ports/capabilities';

/**
 * ADRs numbered below this do not carry gate markers — the convention starts
 * with the #2162 epic's ADRs, and #2169 explicitly scopes out retrofitting
 * checks for pre-existing ADRs.
 */
const MARKER_CONVENTION_STARTS_AT = 48;

/**
 * The registered config-coercion knobs (the `parseTriggerModel` pattern).
 * Adding an entry is a deliberate, reviewed decision — and the fifth entry
 * trips KNOB_THRESHOLD below, which is the point.
 */
const KNOWN_CONFIG_KNOBS = new Map([
  [
    'libs/core/src/invoicing/domain/types/invoice-trigger.types.ts',
    // #3582 widened this knob rather than adding one: the same trigger model,
    // now per document kind, with the legacy key as its fallback.
    {
      helper: 'parseTriggerModel',
      key: 'config.invoicing.triggerModel + config.salesDocument.triggerModels[kind]',
    },
  ],
  [
    'libs/core/src/identifier-mapping/domain/types/stock-safety-buffer.types.ts',
    { helper: 'readStockSafetyBuffer', key: 'config.stockSafetyBuffer' },
  ],
  [
    'libs/core/src/identifier-mapping/domain/types/pricing-rule.types.ts',
    { helper: 'readPricingRule', key: 'config.pricingRule' },
  ],
  [
    'libs/core/src/identifier-mapping/domain/types/price-sync-mode.types.ts',
    { helper: 'readPriceSyncModeConfig', key: 'config.priceSyncMode' },
  ],
  [
    'libs/core/src/identifier-mapping/domain/types/auto-dispatch.types.ts',
    { helper: 'readAutoDispatchConfig', key: 'config.autoDispatch' },
  ],
  [
    // #3554: per-connection buyer-email opt-in (D6 of epic #3510).
    'libs/core/src/identifier-mapping/domain/types/buyer-emails-config.types.ts',
    { helper: 'readBuyerEmailsConfig', key: 'config.buyerEmails' },
  ],
  [
    // #4289: per-connection override of the install-wide buyer data retention
    // defaults (hide old orders, erase buyer personal data).
    'libs/core/src/identifier-mapping/domain/types/buyer-data-retention-config.types.ts',
    { helper: 'readBuyerDataRetentionConfig', key: 'config.buyerDataRetention' },
  ],
  [
    'libs/core/src/sales-documents/domain/types/sales-document-kind.types.ts',
    {
      helper: 'readSalesDocumentRouting',
      key: 'config.invoicing.isPrimary + config.salesDocument.documentKind',
    },
  ],
  [
    'libs/core/src/order-lifecycle/domain/types/lifecycle-authority.types.ts',
    { helper: 'readLifecycleAuthority', key: 'config.lifecycleAuthority' },
  ],
  [
    'libs/core/src/fulfillment-authority/domain/types/authority-config.types.ts',
    {
      helper: 'parseAuthorityConfig',
      key:
        'config.availabilityAuthority + config.sourcingAuthority + config.fulfillmentExecutor + ' +
        'config.orderLifecycleAuthority + config.returnsAuthority + config.refundTrigger',
    },
  ],
  [
    'libs/core/src/inventory/domain/types/stock-location-override.types.ts',
    { helper: 'readStockLocationOverride', key: 'config.stockLocationOverride' },
  ],
  [
    'libs/core/src/shipping/domain/types/dispatch-notification.types.ts',
    {
      helper: 'readTrackingNoticeMoment',
      key: 'config.shipping.trackingNoticeMoment',
    },
  ],
  [
    'libs/core/src/listings/domain/types/price-change-block.types.ts',
    { helper: 'readConnectionCurrency', key: 'config.currency' },
  ],
  [
    'libs/core/src/sales-documents/domain/types/delivery-line.types.ts',
    { helper: 'readDeliveryOnDocuments', key: 'config.deliveryOnDocuments' },
  ],
  [
    'libs/core/src/sales-documents/domain/types/gift-lines.types.ts',
    { helper: 'readGiftConnectionForm', key: 'config.giftOnDocuments' },
  ],
  [
    'libs/core/src/sales-documents/domain/types/batch-schedule.types.ts',
    { helper: 'readBatchSchedule', key: 'config.salesDocument.batchSchedules[kind]' },
  ],
  [
    // #3963: "when the buyer pays later" - mark the destination order paid, or leave it.
    'libs/core/src/identifier-mapping/domain/types/payment-writeback-config.types.ts',
    { helper: 'readPaymentWritebackConfig', key: 'config.paymentWriteback' },
  ],
  [
    'libs/core/src/identifier-mapping/domain/types/catalogue-mode.types.ts',
    // #4280: whether a marketplace SOURCE accepts an order line that matches no
    // catalogue product. Changes what the system DOES (ingestion reaches `ready`
    // instead of parking in `awaiting_mapping`), so it is counted, not excused.
    {
      helper: 'readCatalogueMode',
      key: 'config.catalogueMode',
    },
  ],
  [
    'libs/core/src/orders/domain/types/payment-method-map.types.ts',
    { helper: 'readPaymentMethodMap', key: 'config.paymentMethodMap' },
  ],
  [
    // #4711: whether a shop receives a source attribute no mapping and no rule uses.
    'libs/core/src/identifier-mapping/domain/types/unmapped-attributes.types.ts',
    { helper: 'readSendUnmappedAttributes', key: 'config.sendUnmappedAttributes' },
  ],
  [
    // #4710: whether products of the master catalogue reach a shop without a click.
    'libs/core/src/identifier-mapping/domain/types/catalogue-stream.types.ts',
    { helper: 'readCatalogueStream', key: 'config.catalogueStream' },
  ],
]);

/**
 * Files that match the discovery conjunction but are deliberately NOT knobs.
 * An entry here must say why it is not a knob.
 */
const NON_KNOBS = new Map([
  [
    'libs/core/src/fulfillment-authority/domain/types/authority-attention-reason.types.ts',
    // NOT a per-connection config knob, despite matching both halves of the
    // heuristic. `readAuthorityAttentionEntry` / `readAuthorityAttentionEntries`
    // (#2352) coerce a PERSISTED COLUMN — `order_records.omsAttention` /
    // `returns.omsAttention`, a jsonb array this repo itself writes — not an
    // operator-authored `Connection.config` value; nothing in the file reads
    // `Connection.config` at all. The breadcrumb the scanner matched is a
    // docblock sentence EXPLAINING why three of the eight states are derived
    // from `Connection.config` by `resolveAuthorities` and therefore
    // deliberately NOT persisted here. Counting it would inflate the #1032
    // threshold with a read that coerces OL's own storage, which is the one
    // thing the shared-rules-model conversation is not about.
    'coerces a persisted jsonb column, not Connection.config (#2352)',
  ],
  [
    'libs/core/src/identifier-mapping/domain/types/fulfilment-ownership.types.ts',
    // A per-connection config coercion that is deliberately NOT counted toward
    // the #1032 threshold, and this is a judgement a reviewer should confirm.
    // `config.fulfilmentOwnedByDestination` (#2118) is an operator-declared
    // DISPLAY flag: no server code reads it at runtime (the only core use is
    // refusing a non-boolean on write), it resolves no precedence, blocks no
    // write and feeds no rule - `POST /orders/:id/packed` succeeds whatever it
    // says, and only the browser reads it, to hide OpenLinker's own packing
    // affordances. The accretion #1032's shared rules model exists to replace
    // is knobs that change what the system DOES; this changes what an operator
    // is shown. If it ever starts to drive behaviour it must move to
    // KNOWN_CONFIG_KNOBS and trip the threshold like every other knob.
    'display-only flag no server code dispatches on; changes what is shown, not what happens (#2118)',
  ],
]);

/**
 * At the fifth knob, the shared-rules-model conversation the #1032 cut named
 * is due. Raising this constant is allowed — in the same reviewed change,
 * with a rationale, which is exactly the deliberate revisit the gate exists
 * to force.
 *
 * **Contributing raise — #2305 (ADR-059's `order-lifecycle` vocabulary leaf),
 * one of the two summed into the merged 5 → 7 below.**
 * `readLifecycleAuthority` (`config.lifecycleAuthority`) is registered above as
 * a genuine fifth knob — it is deliberately NOT filed under `NON_KNOBS`, because
 * it really is a per-connection JSONB coercion of exactly the shape this rule
 * counts, and suppressing it would have made the count lie in the one direction
 * that matters.
 *
 * So the gate fired correctly and the conversation IS due. It is deferred here,
 * not dismissed, on these grounds:
 *
 * 1. **#2305 cannot host the consolidation.** It is a types-and-pure-guards
 *    vocabulary leaf with zero sibling-context edges and no module (ADR-053);
 *    a shared per-connection rules model needs persistence and a binding, which
 *    is precisely what the leaf must not grow in this slice.
 * 2. **The knob is required by the design, not accreted casually.** ADR-059 /
 *    design §6.2 R1 puts `LifecycleAuthority` on `Connection.config` on the
 *    SOURCE connection, following the `parseTriggerModel` precedent, because it
 *    is a property of the channel relationship with a zero-config default.
 * 3. **The consolidation already has an owner**: #2169 (epic #2162 § Out of
 *    scope). Raising the bar by one buys exactly one more knob before the gate
 *    fires again — it does not switch the gate off, and the sixth knob will
 *    re-open this same conversation with no further headroom.
 *
 * A reviewer who disagrees should push back on this raise specifically; that
 * argument is the deliberate revisit the gate was built to provoke.
 *
 * **Contributing raise — #2304 (ADR-052 / ADR-053), the other half of the
 * merged 5 → 7 below, with this rationale.** The gate
 * fired on `parseAuthorityConfig`, and the entry above is registered rather than
 * exempted because it genuinely is per-connection JSONB coercion. What it is
 * NOT is a fifth instance of the accretion the threshold watches for: it is one
 * helper reading SIX authority keys through a single enumerated descriptor
 * table (`AUTHORITY_KIND_DESCRIPTORS`), which is the shared model the gate asks
 * for, applied inside one domain — the alternative shape, six sibling
 * `read*`/`parse*` files, would have tripped this same gate five more times and
 * been the accretion. Authority assignment is deliberately config and not a
 * table in v1 (DESIGN-oms-authority-model §3 adjudication 3), so a table is not
 * the available consolidation here.
 *
 * The rung is raised by exactly one, so the NEXT unrelated knob still stops and
 * has this conversation. #2169 remains the tracked revisit.
 *
 * **Merge resolution (#2304 + #2305, orchestrator).** The two vocabulary leaves
 * landed concurrently, each registering its own genuine knob and each raising
 * the rung by one from the same base. The merged tree therefore carries SIX
 * registered knobs, and the threshold is the sum of both raises: 5 -> 7. Both
 * rationales above stand; the invariant preserved is the same in each — the
 * NEXT unrelated knob (the seventh) fires this gate again with zero headroom,
 * and #2169 remains the tracked consolidation.
 *
 * **Contributing raise — #3142 (ADR-072, recurring price propagation), the
 * seventh knob, 7 -> 8.** `readPriceSyncModeConfig` (`config.priceSyncMode`)
 * is registered above rather than exempted: it genuinely is per-connection
 * JSONB coercion of exactly the counted shape, on the DESTINATION connection,
 * and suppressing it would make the count lie in the direction that matters.
 * The gate firing here is not dismissed — it is deferred on the same grounds
 * #2305 and #2304 were:
 *
 * 1. `price-sync-mode.types.ts` is a types-and-pure-helpers file with no
 *    persistence and no binding; a shared per-connection rules model needs
 *    both, which this slice must not grow ahead of the design owning it.
 * 2. The knob is required by the design, not accreted casually: ADR-072
 *    decision 3 keeps `priceSyncMode` a SEPARATE key from `pricingRule`
 *    (rather than folding "whether to auto-apply" into the pricing rule)
 *    because the two axes — how to compute the price, and whether to ask
 *    before publishing it — are independently operator-set per (destination,
 *    feeding source) pair.
 * 3. The consolidation already has an owner (#2169). Raising the bar by one
 *    buys exactly one more knob before the gate fires again — the eighth
 *    knob re-opens this same conversation with no further headroom.
 *
 * A reviewer who disagrees should push back on this raise specifically. Note
 * `pricing-rule.types.ts` was ALSO widened by #3142 (ADR-072 decision 2, the
 * per-source-override shape) — that is the SAME registered knob getting a
 * richer shape, not a second one, and does not itself contribute to this
 * raise.
 *
 * **Contributing raise — #3206, the eighth knob, 8 -> 9.** The gate fired on
 * `readStockLocationOverride`, and it is registered rather than exempted
 * because it genuinely is per-connection JSONB coercion. It is NOT the kind of
 * knob the #1032/#2169 consolidation is aimed at, though: every prior entry
 * coerces a ROUTING or AUTHORITY decision (who issues, who decides, which
 * document, which lifecycle) — exactly the "shared per-connection rules
 * model" #2162 § Out of scope is about. `stockLocationOverride` coerces
 * neither; it is a one-shot OPERATOR ASSERTION of a physical-world fact no
 * master will ever report (ADR-058 decision (2): `locationId IS NULL`
 * permanently means the master declines to locate its stock, for both shipped
 * `InventoryMasterPort` adapters). A rules engine that could express "which
 * connection issues invoice vs. receipt" has no way to express "where is this
 * connection's unlocated stock physically located" — the two aren't the same
 * shape of question, so consolidating this knob into that future engine buys
 * nothing. It stays a candidate for #2169's revisit anyway, since the revisit
 * is about the JSONB-accretion COST, not just the routing-knob shape.
 *
 * The rung is raised by exactly one, so the NEXT unrelated knob still stops and
 * has this conversation. #2169 remains the tracked revisit.
 *
 * Merge note: #3142 took the 7 -> 8 step on `main` while this branch was open,
 * for a different helper, and #3159 then took 8 -> 9 for `readConnectionCurrency`.
 * All three raises are real and independent, so every paragraph stands and the
 * threshold lands on 10 rather than any side silently overwriting the others
 * back down. The gate is `>=`, so 9 registered knobs under a threshold of 10
 * passes while a tenth still stops and has this conversation - verified by
 * adding a probe entry and watching it trip.
 *
 * **Contributing raise — #3143/#3159 (ADR-072 decision 4, currency-mismatch
 * blocking), the eighth knob, 8 -> 9.** `readConnectionCurrency`
 * (`config.currency`) is registered above rather than exempted: it genuinely
 * coerces a per-connection JSONB value of exactly the counted shape (a
 * destination's configured currency, read to decide whether the automatic
 * price-propagation bypass may fire). It is registered even though the #3159
 * review found it currently INERT on the repo's default topology — no
 * destination form writes `config.currency` today, only a PrestaShop
 * SOURCE-side setup form does — because "not yet reachable in practice" is
 * not the same claim as "not a knob"; suppressing it here would make the
 * count lie about the shape of the config surface rather than about how
 * often it fires. The deferral grounds are the same as #2305/#2304/#3142's:
 *
 * 1. `price-change-block.types.ts` is a types-and-pure-helpers file with no
 *    persistence and no binding, exactly like `price-sync-mode.types.ts`
 *    beside it — a shared per-connection rules model needs both, which this
 *    slice must not grow ahead of the design owning it.
 * 2. The knob is required by the design, not accreted casually: ADR-072
 *    decision 4 blocks a currency mismatch by naming why, and doing so needs
 *    to read what currency the destination is configured for.
 * 3. The consolidation already has an owner (#2169). Raising the bar by one
 *    buys exactly one more knob before the gate fires again — the ninth knob
 *    re-opens this same conversation with no further headroom.
 *
 * A reviewer who disagrees should push back on this raise specifically.
 *
 * ## Raised to 11 by #3415 (`config.autoDispatch`)
 *
 * The tenth knob is `readAutoDispatchConfig` - whether a connection buys its
 * shipping label automatically when the holder accepts the work, and with
 * what default parcel weight and template. Registered rather than excused,
 * and the raise is stated here rather than made quietly, on the same three
 * grounds as its predecessors:
 *
 * 1. `auto-dispatch.types.ts` is a types-and-pure-helpers file with no
 *    persistence and no binding, exactly like `price-sync-mode.types.ts` and
 *    `price-change-block.types.ts` beside it. A shared per-connection rules
 *    model needs both, and this slice must not grow one ahead of the design
 *    that owns it.
 * 2. It has to be PER CONNECTION rather than a deployment-wide env flag,
 *    because buying a label spends the operator's money at a carrier. An
 *    operator who wants one shop's parcels bought automatically and another's
 *    bought by hand cannot express that in a global switch, and a global
 *    switch defaulting either way is wrong for somebody.
 * 3. The consolidation already has an owner (#2169), and this raise buys
 *    exactly one more knob before the gate fires again.
 *
 * One thing that is NOT like its predecessors, recorded because it should
 * shape the consolidation rather than be rediscovered: every earlier knob
 * changes how OpenLinker describes or publishes something, while this one
 * decides whether OpenLinker SPENDS. Whatever replaces these ten will need a
 * way to say that a rule costs money, and that is a stronger requirement than
 * any of the nine before it put on it.
 *
 * A reviewer who disagrees should push back on THIS raise specifically.
 */
// #3365 review: raised from 11 to 12 for the eleventh knob, deliberately and
// with the trade named rather than nudged past.
//
// That knob is `config.shipping.notifyMarketplaceOnLabelPurchase`, and it exists
// because #3365 made buying a label notify the marketplace on EVERY install.
// Printing a label and handing a parcel over are two acts, and an install that
// batches labels in the morning was telling buyers "your order shipped" hours
// before anything moved. The alternatives were worse than an eleventh knob: an
// env var makes it install-wide, when the question is per-connection; and
// leaving it unconditional leaves a buyer-facing claim firing everywhere.
//
// What this does NOT do is answer the question the threshold asks. Eleven
// per-connection knobs in JSONB is the accretion #1032's rules model is meant to
// replace, and that is still true - it is simply not something a review fix may
// take on. The number is raised by one so the next knob asks again.
//
// #3905 (ADR-082): raised from 12 to 13 for the twelfth knob,
// `config.deliveryOnDocuments` - how the delivery line is named and taxed on
// receipts and invoices, per buyer country, on the order-source connection.
// Registered rather than excused, because it is exactly the counted shape. It
// is per connection because one Allegro connection sells into several
// countries and the operator names delivery per channel and per carrier; an
// install-wide setting could not express that. It is also the first knob that
// is itself a small rules table (a row per country plus a default), which is
// the shape #1032's shared model would generalise - a useful data point for
// #2169 rather than a reason to build that model inside this slice. The number
// is raised by one so the next knob asks again.
//
// #3554 raised it to 13 for `config.buyerEmails`. Decision D6 (epic #3510) makes
// buyer emails an opt-in PER CONNECTION by design - a marketplace may send only
// transactional emails, a shop also its order confirmation - so an install-wide
// setting would be the wrong scope, and the automation rules that carry the
// email text cannot hold the opt-in either (a rule has no connection axis). The
// #1032 question still stands; it is again raised by one so the next knob asks.
//
// Both landed together, so the threshold is 14: one more for each knob.
//
// #3930 (ADR-083) raised it to 15 for `config.giftOnDocuments` - how a gift line
// appears on receipts and invoices (omit, show at 0.00, priced in, internal
// record). It sits beside `config.deliveryOnDocuments` on the order-source
// connection for the same reason: the operator decides it per sales channel,
// and the document provider's own declaration (`ZeroValueLineSupport`) narrows
// which forms are offered. The #1032 question still stands; raised by one so the
// next knob asks again.
//
// #3963 raised it to 15 for `config.paymentWriteback` - whether a payment that
// arrives after a shop got the order is marked paid there, and which shop state
// "paid" lands on. Per connection by nature: it is a fact about ONE destination
// shop (PrestaShop models paid as a state the operator may have renamed,
// WooCommerce does not), so an install-wide setting could not name the state.
// Registered rather than excused; the #1032 question still stands, and the
// number is raised by one so the next knob asks again.
//
// Two knobs landed on separate branches and met here: the gift-line form
// (#3930) and the batch schedule (#3583), so the registry holds 16 and the
// threshold is raised to 17: one more for each knob, on the same grounds as
// their predecessors (a pure-rules file in a leaf, no persistence, consolidation
// still owned by #2169). The next knob asks again.
//
// #3941 narrows the gift-line knob rather than adding one: the key stays, but it
// is now an optional per-connection OVERRIDE of the OpenLinker-wide default held
// in the `sales_document_settings` singleton (absent = inherit).
//
// #4280 raised it to 18 for `config.catalogueMode` - whether a marketplace source
// accepts an order line with no catalogue match, so an install with only a
// marketplace and no ProductMaster can ingest, track and ship. Per connection by
// nature: it is a fact about ONE source (a shop-backed source expects its lines
// to map; a marketplace-only one cannot), and an install-wide switch or "no
// ProductMaster exists" auto-detection would make an order's outcome depend on
// global mutable state. Registered rather than excused; the #1032 question still
// stands, and the number is raised by one so the next knob asks again.
//
// #4289 raised it to 19 for `config.buyerDataRetention` - when a connection's
// old orders are hidden and its buyers' personal data is erased. It is an
// optional per-connection OVERRIDE of the OpenLinker-wide default held in the
// `operational_settings` singleton (absent = inherit), the same shape #3941
// gave the gift-line form, and per connection by nature: marketplaces carry
// their own retention obligations. Registered rather than excused.
//
// #3774 raised it to 20 for `config.paymentMethodMap` - the operator's
// `{ gateway id: PaymentMethod }` table for gateways a source reports that
// OpenLinker does not recognise. Per connection by nature: each shop names its
// own gateway modules, so an install-wide setting could not hold it, and it is
// a lookup the operator authors rather than a rule. Registered rather than
// excused; raised by one so the next knob asks again.
//
// #4711 raised it to 21 for `config.sendUnmappedAttributes` - whether a shop
// receives a source attribute that no mapping and no rule uses, under its own
// name. Per connection by nature: it changes what ONE shop's product pages show,
// and an install-wide switch would change every shop at once. It is the default
// of the attribute-mapping layer, not a rule of its own, so the rules table cannot
// hold it (a rule names one destination attribute). Registered rather than
// excused; raised by one so the next knob asks again.
//
// #4710 raised it to 22 for `config.catalogueStream` - whether products of the master
// catalogue reach a shop without an operator's click, and as drafts or published. Per
// connection by nature: a seller may keep one shop in step with the catalogue and
// publish to another by hand, and an install-wide switch would start publishing to
// every shop at once.
const KNOB_THRESHOLD = 22;

/** Ladder rungs (ADR-048): sub-capabilities that declare master freshness. */
const KNOWN_RUNGS = new Set(['modified-product-lister.capability.ts']);

/**
 * Capability files under RUNG_DIR that are deliberately NOT ladder rungs.
 * A products sub-capability that is not a freshness rung is recorded here so
 * the rung count stays honest.
 *
 * `product-tax-rate-reader.capability.ts` (#2054, ADR-063) reports the tax rate
 * a product carries, not when the master last changed it, so it says nothing
 * about freshness and must not count toward ADR-048's third-rung gate.
 *
 * `bulk-product-reader.capability.ts` (#2593, ADR-048) says the adapter can
 * hydrate many products in one read. That is a cost claim, not a freshness one -
 * it answers "how cheaply", never "what changed since" - so the sweep still has
 * to enumerate everything and it must not count toward the third-rung gate.
 */
const NON_RUNGS = new Set([
  'product-tax-rate-reader.capability.ts',
  'bulk-product-reader.capability.ts',
  // Reads a bundle's composition; says nothing about master freshness (#3932).
  'bundle-reader.capability.ts',
  'product-creator.capability.ts',
  // States a quantity for a new shop product; says nothing about freshness (#4710).
  'opening-stock-reader.capability.ts',
]);

/** ADR-048: "a third rung appearing is the signal to revisit the ladder." */
const RUNG_THRESHOLD = 3;

/* ------------------------------------------------------------------ */
/* Rule 1 — gate markers                                               */
/* ------------------------------------------------------------------ */

/**
 * Find unmarked inline reversal gates in one ADR's text.
 *
 * Inline gates may wrap across a line break between "gate" and the marker
 * (ADR-050 decision 5 does), so each occurrence is checked against a
 * whitespace-normalised window rather than a single line. The ADR-048 block
 * heading (`**Reversal gates**`) is recognised by its plural + `**` suffix
 * and skipped — its bullets are pre-classified `- *Countable*:` /
 * `- *Prose-only*:` by construction.
 *
 * Returns the character offsets of violating occurrences.
 */
export function findUnmarkedInlineGates(text) {
  const violations = [];
  const occurrence = /\*Reversal gate/g;
  let match;
  while ((match = occurrence.exec(text)) !== null) {
    const rest = text.slice(match.index);
    if (rest.startsWith('*Reversal gates**')) {
      continue; // ADR-048 block-form heading — bullets are pre-classified.
    }
    const window = rest.slice(0, 160).replace(/\s+/g, ' ');
    if (!/^\*Reversal gate \((countable|prose-only)\)/.test(window)) {
      violations.push(match.index);
    }
  }
  return violations;
}

function lineOfOffset(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

/**
 * Total live occurrences of the "*Reversal gate" convention phrase across
 * `text`, marked or unmarked or inside the ADR-048 block heading. This is
 * the floor's raw material: `checkGateMarkers` only ever reports on
 * UNMARKED occurrences, so if the convention phrase itself were reworded
 * everywhere (or a filename pattern changed and nothing was scanned), the
 * unmarked-count check would silently read zero violations forever — a
 * pass with nothing left to check. Counting every occurrence, marked or
 * not, is what lets `evaluateGateOccurrenceFloor` catch that (#2792).
 */
export function countGateOccurrences(text) {
  return (text.match(/\*Reversal gate/g) || []).length;
}

/**
 * As of filing (#2792), 38 live occurrences are scanned across ADR-048+.
 * Set well below that so a handful of gates legitimately closing (ADR-048's
 * whole point) never trips this — but high enough that a wholesale rewording
 * of the convention phrase (which would drop the live count to 0) still
 * fails loudly instead of reading as a quiet, permanent pass.
 */
const MIN_GATE_MARKER_OCCURRENCES = 20;

/**
 * Pure evaluator, mirroring `evaluateKnobs` / `evaluateRungs` below — a
 * count under the floor names the gap and floors at 0 rather than reporting
 * a pass over nothing.
 */
export function evaluateGateOccurrenceFloor({ count, min }) {
  if (count < min) {
    return (
      `only ${count} "*Reversal gate" occurrence(s) were found across ADR-${String(MARKER_CONVENTION_STARTS_AT).padStart(3, '0')}+ ` +
      `(expected at least ${min}). Zero matches reads as a pass with nothing to check - if the ` +
      `convention phrase was reworded, this floor is what catches it. check-architecture-gates.mjs ` +
      `is likely broken (wrong ADR_DIR / phrase spelling), not the ADR corpus - fix the script, or ` +
      `lower MIN_GATE_MARKER_OCCURRENCES in the same reviewed change if gates have genuinely closed.`
    );
  }
  return null;
}

function checkGateMarkers() {
  const failures = [];
  const adrDirAbs = join(REPO_ROOT, ADR_DIR);
  let totalOccurrences = 0;
  for (const name of readdirSync(adrDirAbs)) {
    const numberMatch = /^(\d{3})-.*\.md$/.exec(name);
    if (!numberMatch) continue;
    if (Number(numberMatch[1]) < MARKER_CONVENTION_STARTS_AT) continue;
    const rel = `${ADR_DIR}/${name}`;
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    totalOccurrences += countGateOccurrences(text);
    for (const offset of findUnmarkedInlineGates(text)) {
      failures.push(
        `${rel}:${lineOfOffset(text, offset)} — unmarked reversal gate. Every gate in ADR-048+ ` +
          `must be classified for #2169: write it as \`*Reversal gate (countable):*\` or ` +
          `\`*Reversal gate (prose-only):*\`.`
      );
    }
  }
  const floorFailure = evaluateGateOccurrenceFloor({
    count: totalOccurrences,
    min: MIN_GATE_MARKER_OCCURRENCES,
  });
  if (floorFailure) failures.push(floorFailure);
  return failures;
}

/* ------------------------------------------------------------------ */
/* Rule 2 — config knobs                                               */
/* ------------------------------------------------------------------ */

/**
 * A domain `*.types.ts` file is a knob CANDIDATE iff it carries the
 * `Connection.config` breadcrumb AND exports a `read*`/`parse*` coercion
 * function. Both halves are required: the breadcrumb alone also matches the
 * file that merely defines `ConnectionConfig` and a file that mentions a
 * config key in a doc comment.
 */
export function isKnobCandidate(text) {
  return (
    text.includes('Connection.config') &&
    /export (?:function|const) (?:read|parse)[A-Z]\w*/.test(text)
  );
}

function* walkTypesFiles(dirAbs) {
  for (const entry of readdirSync(dirAbs)) {
    const abs = join(dirAbs, entry);
    if (statSync(abs).isDirectory()) {
      yield* walkTypesFiles(abs);
    } else if (abs.includes('/domain/types/') && entry.endsWith('.types.ts')) {
      yield abs;
    }
  }
}

export function evaluateKnobs({ knownCount, threshold }) {
  if (knownCount >= threshold) {
    return (
      `${knownCount} per-connection config-coercion knobs are registered — at ${threshold}, the ` +
      `#1032 rules/automation-engine cut (epic #2162 § Out of scope) said to reconsider a shared ` +
      `per-connection rules model instead of accreting knob-by-knob in JSONB. Either consolidate, ` +
      `or raise KNOB_THRESHOLD in scripts/check-architecture-gates.mjs in the same reviewed ` +
      `change, with a rationale. See #2169.`
    );
  }
  return null;
}

function checkConfigKnobs() {
  const failures = [];
  for (const [rel, { helper, key }] of KNOWN_CONFIG_KNOBS) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) {
      failures.push(
        `stale registry entry: ${rel} (${helper} — ${key}) no longer exists — remove it from ` +
          `KNOWN_CONFIG_KNOBS in scripts/check-architecture-gates.mjs.`
      );
      continue;
    }
    const text = readFileSync(abs, 'utf8');
    if (!isKnobCandidate(text)) {
      failures.push(
        `stale registry entry: ${rel} no longer matches the knob pattern (Connection.config ` +
          `breadcrumb + exported read*/parse* helper) — update KNOWN_CONFIG_KNOBS.`
      );
      continue;
    }
    if (!new RegExp(`export (?:function|const) ${helper}\\b`).test(text)) {
      failures.push(
        `stale registry entry: ${rel} no longer exports ${helper} — update the entry's helper ` +
          `name in KNOWN_CONFIG_KNOBS so the registry stays self-verifying.`
      );
    }
  }

  // NON_KNOBS gets the same staleness treatment as KNOWN_CONFIG_KNOBS above.
  // A suppression that outlives the thing it suppresses is invisible — nothing
  // else in this rule would ever mention the entry again — and this matters
  // most for exactly the case that motivated the first entry: a superseded
  // helper suppressed here, then deleted, leaves a dead exemption that the
  // next reader has to disprove by hand.
  for (const [rel, reason] of NON_KNOBS) {
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) {
      failures.push(
        `stale NON_KNOBS entry: ${rel} ("${reason}") no longer exists — remove it from ` +
          `NON_KNOBS in scripts/check-architecture-gates.mjs.`
      );
      continue;
    }
    if (!isKnobCandidate(readFileSync(abs, 'utf8'))) {
      failures.push(
        `stale NON_KNOBS entry: ${rel} ("${reason}") no longer matches the knob pattern, so the ` +
          `exemption is doing nothing — remove it from NON_KNOBS.`
      );
    }
  }

  for (const abs of walkTypesFiles(join(REPO_ROOT, CORE_SRC))) {
    const rel = abs.slice(REPO_ROOT.length + 1);
    if (KNOWN_CONFIG_KNOBS.has(rel) || NON_KNOBS.has(rel)) continue;
    if (isKnobCandidate(readFileSync(abs, 'utf8'))) {
      failures.push(
        `${rel} — looks like a new per-connection config-coercion knob (Connection.config ` +
          `breadcrumb + exported read*/parse* helper). Register it deliberately: add it to ` +
          `KNOWN_CONFIG_KNOBS (it counts toward the #1032 threshold) or to NON_KNOBS with a ` +
          `reason, in scripts/check-architecture-gates.mjs.`
      );
    }
  }

  const thresholdFailure = evaluateKnobs({
    knownCount: KNOWN_CONFIG_KNOBS.size,
    threshold: KNOB_THRESHOLD,
  });
  if (thresholdFailure) failures.push(thresholdFailure);
  return failures;
}

/* ------------------------------------------------------------------ */
/* Rule 3 — ladder rungs                                               */
/* ------------------------------------------------------------------ */

export function evaluateRungs({ rungCount, threshold }) {
  if (rungCount >= threshold) {
    return (
      `${rungCount} master-capability ladder rungs exist — ADR-048's countable gate says a third ` +
      `rung is the signal to revisit whether the ladder should be a single negotiated capability ` +
      `instead. Reconsider before adding it, or raise RUNG_THRESHOLD in the same reviewed change ` +
      `with a rationale. See #2169.`
    );
  }
  return null;
}

function checkLadderRungs() {
  const failures = [];
  const dirAbs = join(REPO_ROOT, RUNG_DIR);
  // No early return on a missing directory: the KNOWN_RUNGS stale check below
  // must still run, or a deleted/moved capabilities dir passes silently with a
  // registry pointing at nothing.
  if (existsSync(dirAbs)) {
    for (const entry of readdirSync(dirAbs)) {
      if (!entry.endsWith('.capability.ts')) continue;
      if (KNOWN_RUNGS.has(entry) || NON_RUNGS.has(entry)) continue;
      failures.push(
        `${RUNG_DIR}/${entry} — unclassified products sub-capability. If it declares master ` +
          `freshness (a ladder rung, ADR-048), add it to KNOWN_RUNGS (it counts toward the ` +
          `third-rung gate); otherwise add it to NON_RUNGS, in scripts/check-architecture-gates.mjs.`
      );
    }
  }
  for (const rung of KNOWN_RUNGS) {
    if (!existsSync(join(dirAbs, rung))) {
      failures.push(
        `stale registry entry: ${RUNG_DIR}/${rung} no longer exists — remove it from KNOWN_RUNGS.`
      );
    }
  }
  // Symmetric with the NON_KNOBS staleness check in rule 2: an exemption that
  // outlives its file is a silent one.
  for (const rung of NON_RUNGS) {
    if (!existsSync(join(dirAbs, rung))) {
      failures.push(
        `stale NON_RUNGS entry: ${RUNG_DIR}/${rung} no longer exists — remove it from NON_RUNGS.`
      );
    }
  }
  const thresholdFailure = evaluateRungs({
    rungCount: KNOWN_RUNGS.size,
    threshold: RUNG_THRESHOLD,
  });
  if (thresholdFailure) failures.push(thresholdFailure);
  return failures;
}

/* ------------------------------------------------------------------ */
/* Self-check                                                          */
/* ------------------------------------------------------------------ */

function selfCheck() {
  const cases = [];
  const expect = (name, actual, expected) => {
    cases.push({ name, pass: actual === expected, actual, expected });
  };

  // gate-markers: marked inline forms pass.
  expect(
    'marked (countable) gate passes',
    findUnmarkedInlineGates('x. *Reversal gate (countable):* a thing.').length,
    0
  );
  expect(
    'marked (prose-only) gate passes',
    findUnmarkedInlineGates('x. *Reversal gate (prose-only):* a thing.').length,
    0
  );
  // The ADR-050 decision-5 shape: marker wraps across a line break.
  expect(
    'line-wrapped marker passes',
    findUnmarkedInlineGates('today. *Reversal gate\n(prose-only), owned by this ADR:* a lane.').length,
    0
  );
  expect(
    'unmarked inline gate fails',
    findUnmarkedInlineGates('payload. *Reversal gate:* a fact is found.').length,
    1
  );
  // The ADR-048 block heading must not trip the inline rule.
  expect(
    'block-form heading is skipped',
    findUnmarkedInlineGates(
      '**Reversal gates** (marked for #2169):\n- *Countable*: an enqueue site.\n- *Prose-only*: pain.'
    ).length,
    0
  );

  // config-knobs: the conjunction is load-bearing.
  expect(
    'breadcrumb + exported read* is a candidate',
    isKnobCandidate('/** on `Connection.config` */\nexport function readFooBar(config) {}'),
    true
  );
  expect(
    'breadcrumb + exported const arrow read* is a candidate',
    isKnobCandidate('/** on `Connection.config` */\nexport const readFooBar = (config) => 0;'),
    true
  );
  expect(
    'breadcrumb-only doc mention is NOT a candidate (resolve-concurrency shape)',
    isKnobCandidate('/** operator `Connection.config.rateLimit.maxConcurrent` bound */\nexport type X = 1;'),
    false
  );
  expect(
    'exported read* without breadcrumb is NOT a candidate',
    isKnobCandidate('export function readSomethingElse(value) {}'),
    false
  );

  // thresholds fire exactly at the boundary.
  expect('knob count below threshold passes', evaluateKnobs({ knownCount: 4, threshold: 5 }), null);
  expect(
    'fifth knob trips the #1032 threshold',
    evaluateKnobs({ knownCount: 5, threshold: 5 }) !== null,
    true
  );
  expect('rung count below threshold passes', evaluateRungs({ rungCount: 1, threshold: 3 }), null);
  expect(
    'third rung trips the ADR-048 gate',
    evaluateRungs({ rungCount: 3, threshold: 3 }) !== null,
    true
  );

  // gate-marker occurrence floor (#2792): counts every occurrence of the
  // phrase, marked or not, and a live corpus reworded to drop it entirely
  // must fail loudly rather than reading as a clean pass.
  expect(
    'countGateOccurrences counts marked and unmarked alike',
    countGateOccurrences(
      '*Reversal gate (countable):* a. *Reversal gate:* b. **Reversal gates** (heading):'
    ),
    3
  );
  expect('count above floor passes', evaluateGateOccurrenceFloor({ count: 38, min: 20 }), null);
  expect(
    'count of zero (a reworded phrase) trips the floor',
    evaluateGateOccurrenceFloor({ count: 0, min: 20 }) !== null,
    true
  );

  const failed = cases.filter((c) => !c.pass);
  if (failed.length > 0) {
    for (const c of failed) {
      console.error(`✖ check-architecture-gates --self-check: ${c.name} (got ${c.actual}, want ${c.expected})`);
    }
    process.exit(1);
  }
  console.log(`✓ check-architecture-gates --self-check: ${cases.length} case(s) passed.`);
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

function main() {
  if (process.argv.includes('--self-check')) {
    selfCheck();
    return;
  }

  const failures = [
    ...checkGateMarkers().map((f) => `[gate-markers] ${f}`),
    ...checkConfigKnobs().map((f) => `[config-knobs] ${f}`),
    ...checkLadderRungs().map((f) => `[ladder-rungs] ${f}`),
  ];

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`✖ check-architecture-gates ${failure}`);
    }
    process.exit(1);
  }

  console.log(
    `✓ check-architecture-gates: gates marked in ADR-${String(MARKER_CONVENTION_STARTS_AT).padStart(3, '0')}+, ` +
      `${KNOWN_CONFIG_KNOBS.size}/${KNOB_THRESHOLD} config knobs, ` +
      `${KNOWN_RUNGS.size}/${RUNG_THRESHOLD} ladder rungs.`
  );
}

main();
