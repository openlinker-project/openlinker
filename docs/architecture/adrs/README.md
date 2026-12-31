# Architecture Decision Records (ADRs)

OpenLinker uses Architecture Decision Records to capture the **why** of architectural choices: what we picked, what we rejected, and what the trade-offs are. ADRs complement [`docs/plans/`](../../plans/) (the *what* of implementation) and [`docs/architecture-overview.md`](../../architecture-overview.md) (the current state of the system).

If you've ever asked "why does this work this way?" and couldn't find an answer in the code, an ADR is what was missing.

## When to write an ADR

Write one when **any** of the following holds:

- A choice affects multiple bounded contexts or the plugin contract.
- The decision has non-trivial trade-offs and at least one alternative was seriously considered.
- Future maintainers might ask "why didn't we just do X instead?"
- A future change would require coordinated migration across packages.

## When NOT to write an ADR

Don't write one for:

- Local refactors confined to one file or module.
- Bug fixes.
- Adding a feature without architectural impact.
- Routine dependency upgrades.

These belong in commit messages and PR descriptions.

## Conventions

### Numbering

ADRs are numbered sequentially with a 3-digit zero-padded prefix: `001`, `002`, … Filenames follow `NNN-kebab-case-title.md`. The title line in the ADR itself reads `# ADR-NNN: Title`.

### Status

- **Proposed** — under discussion, not yet adopted.
- **Accepted** — adopted; current direction.
- **Superseded by ADR-NNN** — replaced; kept in place for historical context.
- **Deprecated** — decision no longer applies; no replacement (e.g., the feature was removed).

ADRs are **append-only**. Never edit an accepted ADR's body to change the decision — write a new ADR that supersedes it.

### Dates

- **Forward-looking ADRs** (written at decision time): use today's date.
- **Retrospective ADRs** (documenting a decision that already shipped): use the date the underlying decision merged to `main`. Preserves historical accuracy and lets readers correlate the ADR with the code state.

### Authors

- **Forward-looking ADRs**: list the primary author and any co-authors (`@handle`).
- **Retrospective ADRs**: use `Authors: OpenLinker maintainers (retrospective documentation of decisions made across PRs #NNN, #MMM)`. Avoids speaking-for-someone-else on multi-author decisions and makes the multi-source nature of the record explicit.
- **Retrospective ADRs predating the audit trail** (e.g., foundational decisions made at project inception, before there are PRs to cite): drop the "across PRs" tail — `Authors: OpenLinker maintainers (retrospective documentation)` is the right form.

### Length

Aim for **under 500 words**. Exceed only when the "Alternatives considered" section genuinely needs more than three options to be honest. The discipline forces sharp decisions; a 2000-word ADR usually reads like a design doc and should live in `docs/plans/` instead.

### Linking

Use canonical OpenLinker link styles:

- **Issues / PRs**: bare `#NNN` markdown. GitHub auto-links them within this repo.
- **Other ADRs**: relative path `[ADR-NNN](./NNN-...md)`.
- **Doc files**: relative path `[file](../file.md)`.
- **External GitHub URLs**: avoid unless absolutely necessary. The `scripts/check-repo-urls.mjs` invariant enforces canonical `openlinker-project/openlinker` URLs and will fail the build on full URLs that drift.

## Cross-linking from architecture-overview.md

When an ADR documents a section of `docs/architecture-overview.md`, add a single italic pointer line at the top of that section, immediately after the section header:

```markdown
## Capability Abstractions (Business Roles)

*See [ADR-002](./architecture/adrs/002-capability-ports-with-sub-capabilities.md) for the decision rationale.*

Instead of coding directly against specific systems …
```

One pointer per section, identical format every time.

## How to write a new ADR

1. Copy [`template.md`](./template.md) to `NNN-kebab-case-title.md` where `NNN` is the next free 3-digit number — pick one higher than the highest number in the index below. `scripts/check-adr-numbers.mjs` (run from `pnpm lint`) fails the build if it's already taken, not just by another file in this tree but by anything already on `origin/main` — so a collision with a sibling PR is caught at merge time rather than producing a silent duplicate.
2. Fill in each section. Keep it short — the goal is "future maintainer can answer 'why?' in 90 seconds."
3. List 1–3 seriously-considered alternatives with one-line rationale for rejection each.
4. **For retrospective ADRs only**: verify specifics against the actual implementation (env-var names, column shapes, service names, default values), not just against other docs. Docs can be incomplete or out-of-date; the code is the source of truth. An ADR that confidently states incorrect specifics is worse than no ADR — it corrupts the audit trail.
5. Open the PR. Reviewers focus on whether the decision is well-stated, the alternatives section is honest, and specifics are accurate. Prose polish is not the bar.
6. If an existing ADR is superseded by your new one, update the old ADR's Status line to `Superseded by ADR-NNN` and add a `## Supersedes` section to the new ADR pointing at the old one. Do not edit the old ADR's body.

> *Reversal-gate markers (#2169):* if your ADR carries reversal gates, classify each one as `*Reversal gate (countable):*` (mechanically checkable — a count, a grep, a registry) or `*Reversal gate (prose-only):*` (needs human observation or judgment). `scripts/check-architecture-gates.mjs` (run from `pnpm lint`) fails the build on an unmarked gate in ADR-048 and later, and enforces the currently-countable ones. Pre-048 ADRs predate the convention and are deliberately not retrofitted.

## Index

| ADR | Title | Status | Date |
|---|---|---|---|
| [ADR-001](./001-hexagonal-architecture-and-bounded-contexts.md) | Hexagonal architecture and bounded contexts | Accepted | 2024-10 (approx) |
| [ADR-002](./002-capability-ports-with-sub-capabilities.md) | Capability ports with sub-capability composition | Accepted | 2026-01-15 |
| [ADR-003](./003-plugin-sdk-trust-model.md) | Plugin SDK trust model | Accepted | 2026-04-30 |
| [ADR-004](./004-identifier-mapping-service.md) | Identifier mapping as core service with single seed | Accepted | 2024-11 (approx) |
| [ADR-005](./005-postgres-authoritative-job-dedup.md) | Postgres-authoritative job dedup with Redis Streams as transport | Accepted | 2026-05-13 |
| [ADR-006](./006-credentials-encryption-at-rest.md) | AES-256-GCM credentials encryption with prod-gate | Accepted | 2026-05-15 |
| [ADR-007](./007-syncjob-status-vs-outcome-split.md) | SyncJob status-vs-outcome split | Accepted | 2026-04-15 |
| [ADR-008](./008-auth-failure-classifier-connection-reauth.md) | Marketplace-agnostic auth-failure classifier for connection re-auth flagging | Accepted | 2026-05-24 |
| [ADR-009](./009-persisted-offer-status-snapshots.md) | Persisted offer-status snapshots | Accepted | 2026-05-23 |
| [ADR-010](./010-variant-keyed-master-inventory.md) | Variant-keyed master inventory | Accepted | 2026-05-24 |
| [ADR-011](./011-domain-entity-behavior.md) | Domain entity behavior — anemic-by-default with pure read-only derivations | Accepted | 2026-05-25 |
| [ADR-012](./012-branch-1-fulfillment-modeling.md) | Branch-1 (OMP-fulfilled) fulfillment modeling — delegate-to-OMP, not a degenerate shipping adapter | Accepted | 2026-05-25 |
| [ADR-013](./013-neutral-oauth-completion-port.md) | Neutral OAuth-completion port — relocate Allegro OAuth into the plugin | Accepted | 2026-05-28 |
| [ADR-014](./014-source-authoritative-order-pricing.md) | Source-authoritative order pricing | Proposed | 2026-05-30 |
| [ADR-015](./015-inbound-event-routing-capability-translated.md) | Capability-driven, plugin-translated inbound webhook event routing | Accepted | 2026-05-30 |
| [ADR-016](./016-prestashop-order-create-via-validateorder.md) | Create PrestaShop orders through `validateOrder`, not the raw webservice | Proposed | 2026-05-30 |
| [ADR-017](./017-cross-origin-order-reingestion-guard.md) | Skip re-ingestion of orders re-read from a destination connection | Accepted | 2026-06-01 |
| [ADR-018](./018-dpd-polska-rest-api-over-soap.md) | DPD Polska transport: native REST DPDServices API over legacy SOAP | Proposed | 2026-06-02 |
| [ADR-019](./019-synchronous-bulk-shipment-dispatch.md) | Synchronous bulk shipment dispatch (loop the per-order seam) | Accepted | 2026-06-03 |
| [ADR-020](./020-neutral-delivery-intent-shipping-dispatch.md) | Neutral delivery intent as the shipping-dispatch caller contract | Accepted | 2026-06-05 |
| [ADR-021](./021-third-party-native-inbound-webhook-ingestion.md) | Third-party-native inbound webhook ingestion via a per-provider decoder | Proposed | 2026-06-08 |
| [ADR-022](./022-dpd-tracking-soap-dpdinfoservices.md) | DPD Polska tracking transport: SOAP DPDInfoServices (dual-transport plugin) | Proposed | 2026-06-11 |
| [ADR-023](./023-cross-platform-category-and-attribute-projection.md) | Cross-platform category placement and attribute projection | Accepted | 2026-06-13 |
| [ADR-024](./024-destination-listing-capabilities.md) | Destination listing capabilities — marketplace OfferManager vs shop ProductPublisher | Accepted | 2026-06-13 |
| [ADR-025](./025-erli-marketplace-adapter.md) | Erli marketplace adapter — reconciliation-first posture, API-key auth, Allegro-ID taxonomy reuse | Accepted | 2026-06-12 |
| [ADR-026](./026-country-agnostic-invoicing-domain.md) | Country-agnostic invoicing domain with capability decomposition | Accepted | 2026-06-16 |
| [ADR-027](./027-order-status-writeback-capability-and-relay.md) | Order status writeback capability (event-as-data) & lifecycle relay | Accepted | 2026-06-22 |
| [ADR-028](./028-order-cancellation-stock-restore.md) | Order-cancellation-observe hook → marketplace stock-restore | Proposed | 2026-06-22 |
| [ADR-029](./029-versioning-and-release-strategy.md) | Versioning and release strategy (four axes) | Accepted | 2026-06-30 |
| [ADR-030](./030-infakt-ksef-indirection.md) | Infakt as a KSeF intermediary — `RegulatoryStatusReader`, not `RegulatoryTransmitter` | Accepted | 2026-07-02 |
| [ADR-031](./031-erli-allegro-category-catalog-via-client-credentials.md) | Erli category/parameter browsing via an Erli-owned Allegro client-credentials token | Proposed | 2026-07-07 |
| [ADR-032](./032-demo-only-vendor-neutral-analytics-config-seam.md) | Demo-only, vendor-neutral analytics/integration config seam on `/system/config` | Proposed | 2026-07-08 |
| [ADR-033](./033-openlinker-as-mcp-server.md) | Expose OpenLinker as an MCP server | Proposed | 2026-07-11 |
| [ADR-034](./034-mcp-authorization-user-issued-pats.md) | MCP authorization — user-issued Personal Access Tokens (Resource Server); OAuth AS deferred | Proposed | 2026-07-12 |
| [ADR-035](./035-ctc-offline-degraded-mode-issuance-lifecycle.md) | CTC offline / degraded-mode issuance lifecycle | Proposed | 2026-07-16 |
| [ADR-036](./036-cross-context-read-model-joins.md) | Cross-context read-model joins by table name (server-side sort/filter across contexts) | Accepted | 2026-07-17 |
| [ADR-037](./037-destination-taxonomy-read-model.md) | Destination taxonomy as a synced read model in `listings` (retires the platform-named Allegro category cache) | Proposed | 2026-07-30 |
| [ADR-038](./038-per-connection-outbound-rate-limiting.md) | Per-connection outbound rate limiting via a shared transport + ambient priority context | Proposed | 2026-07-30 |
| [ADR-039](./039-order-analytics-read-model-persistence-strategy.md) | Order analytics read model — denormalized columns + line-item table, no materialized view | Proposed | 2026-08-07 |
| [ADR-040](./040-order-time-fx-stamping-against-a-system-reporting-currency.md) | Order-time FX stamping against a system-wide reporting currency | Proposed | 2026-08-13 |
| [ADR-041](./041-sales-document-routing-policy.md) | Sales-document routing policy - which document type and which connection an order gets | Proposed | 2026-08-13 |
| [ADR-042](./042-fiscalization-capability.md) | Fiscalization as a capability distinct from invoicing | Proposed | 2026-08-13 |
| [ADR-043](./043-order-lifecycle-derived-from-fact-ledger.md) | Order lifecycle as a derived projection over a per-axis fact ledger | Proposed | 2026-08-14 |
| [ADR-044](./044-order-changeset-proposed-then-confirmed.md) | Order mutations as proposed-then-confirmed changes (proposal record; composition machinery deferred) | Proposed | 2026-08-14 |
| [ADR-045](./045-pack-policy-per-connection-config.md) | Pack policy as a validated per-connection config pair (flow entity deferred) | Proposed - partly shipped (bench `packPolicy`, #4387) | 2026-08-14 |
| [ADR-046](./046-adapter-declared-description-format.md) | Adapter-declared description format - the destination declares its HTML contract, core enforces it, the frontend composes from it | Accepted | 2026-08-19 |
| [ADR-047](./047-streamed-per-variant-progress.md) | Streamed per-variant progress for long marketplace fan-outs - NDJSON over POST, a sibling streaming capability, retry only before the first event | Proposed | 2026-08-20 |
| [ADR-048](./048-incremental-catalog-replication.md) | Incremental catalog replication - adapter-declared master capability ladder, two cadences with prune authority on the reconciliation pass, budget-bounded resumable runs | Accepted | 2026-08-20 |
| [ADR-049](./049-durability-spine-and-domain-event-contract.md) | Durability spine and the domain-event contract - work row in the business transaction, contract without a bus | Accepted | 2026-08-20 |
| [ADR-050](./050-workload-isolation-concurrency-lanes.md) | Workload isolation - concurrency lanes by starvation cost, per-lane caps keyed by scope, not strict priority, not separate deployables | Accepted | 2026-08-21 |
| [ADR-051](./051-worker-topology-one-artifact-roles.md) | Worker topology - one artifact, four roles (jobs/events/scheduler/maintenance), cardinality-driven with lease-enforced singletons | Accepted | 2026-08-21 |
| [ADR-052](./052-independently-assignable-fulfillment-authorities.md) | Independently assignable, physically scoped fulfilment authorities (the OMS authority matrix) | Proposed | 2026-08-21 |
| [ADR-053](./053-fulfillment-authority-vocabulary-leaf.md) | `fulfillment-authority` as a dependency-free vocabulary leaf; resolution in the owning contexts | Proposed | 2026-08-21 |
| [ADR-054](./054-fulfillment-work-unit-of-assignment.md) | `FulfillmentWork` as the unit of assignment; config for pre-existing scopes, handshake for flow-created objects | Proposed | 2026-08-21 |
| [ADR-055](./055-oms-as-credentialless-connection-plugin.md) | OL's OMS ships as a credential-less connection-backed plugin (`@openlinker/oms`, publishable-but-not-published) | Proposed | 2026-08-21 |
| [ADR-056](./056-refund-and-fiscal-authority-never-leave-ol.md) | Refund and fiscal authority never leave OpenLinker | Proposed | 2026-08-21 |
| [ADR-057](./057-adr-017-authoritative-reingestion-amendment.md) | Superseding ADR-017 for authoritative re-ingestion (destination vs lifecycle-fact-producer) | Proposed | 2026-08-21 |
| [ADR-058](./058-multi-location-positions-reservations-availability-authority.md) | Multi-location inventory positions with provenance | Proposed | 2026-08-21 |
| [ADR-059](./059-order-lifecycle-derived-phase.md) | Order lifecycle phase as a derived projection over persisted facts (supersedes ADR-043 on acceptance) | Proposed | 2026-08-21 |
| [ADR-060](./060-returns-aggregate-above-source-projection.md) | Returns as an OL-owned aggregate above the source projection | Proposed | 2026-08-21 |
| [ADR-061](./061-advisory-reservations-and-availability-authority.md) | OL-owned advisory reservations and the `AvailabilityAuthority` capability | Proposed | 2026-08-21 |
| [ADR-062](./062-trust-posture-authority-holding-capabilities.md) | Trust posture for authority-holding capabilities | Proposed | 2026-08-21 |
| [ADR-063](./063-per-line-tax-rate-resolution-and-provenance.md) | Per-line tax-rate resolution, provenance and rounding ownership - master first then channel, three answer states, projection at sync, adapter-owned rounding | Proposed | 2026-08-21 |
| [ADR-064](./064-analytics-display-currency-conversion.md) | Analytics display-currency conversion is a read-only, aggregate-level transform (no restatement of the ADR-040 stamp) | Proposed | 2026-08-25 |
| [ADR-065](./065-sales-document-read-surface.md) | One per-order sales-document read, and no third state vocabulary | Proposed | 2026-08-26 |
| [ADR-066](./066-prestashop-webservice-first-integration.md) | The PrestaShop integration stays Webservice-first; shop-side PHP is added only where the Webservice loses structurally | Accepted | 2026-08-27 |
| [ADR-067](./067-freshness-token-write-ordering.md) | Ordering a concurrent write by a single-clock freshness token plus a short per-target lock | Accepted | 2026-08-27 |
| [ADR-068](./068-page-to-the-end-or-fail-loudly.md) | Page to the end or fail loudly - a truncated read must never be indistinguishable from a complete one | Accepted | 2026-08-27 |
| [ADR-069](./069-operator-settable-sweep-pacing.md) | Sweep pacing is the operator's decision, bounded by a two-tier ceiling, and reported must equal enforced | Accepted | 2026-08-28 |
| [ADR-070](./070-sales-document-market-discovery.md) | Market discovery, and what OpenLinker may recommend | Proposed | 2026-08-26 |
| [ADR-071](./071-pack-station-principal.md) | The pack station has no principal of its own | Proposed | 2026-09-02 |
| [ADR-072](./072-recurring-price-propagation.md) | Recurring price propagation is opt-in, destination-owned, and cost-blind by necessity | Proposed | 2026-09-10 |
| [ADR-073](./073-buyer-tax-identity-and-dual-role-document-connections.md) | Buyer tax identity, the fiscalization/invoicing split, and dual-role connections | Accepted | 2026-09-11 |
| [ADR-074](./074-fulfillment-work-pre-assignment.md) | Pre-assigning a `FulfillmentWork` to a packer | Proposed | 2026-09-21 |
| [ADR-075](./075-per-destination-relay-claims.md) | Per-destination relay claims | Proposed | 2026-09-25 |
| [ADR-076](./076-frontend-display-derivation-over-server-vocabularies.md) | A frontend may derive a display sentence from server-owned vocabularies, never legality | Accepted | 2026-09-28 |
| [ADR-077](./077-catalogue-prices-are-gross.md) | Catalogue prices are gross; tax-basis conversion is adapter-owned | Proposed | 2026-10-12 |
| [ADR-078](./078-neutral-fiscal-annotation-flags.md) | Neutral fiscal-annotation flags on the invoicing command (cash-basis/self-billing/split-payment/margin/exemption/triangulation) - provider maps to FA(3) Adnotacje | Accepted | 2026-07-15 |
| [ADR-082](./082-delivery-line-on-sales-documents.md) | The delivery line on sales documents is configured per buyer country, and a receipt names its VAT rate | Proposed | 2026-10-30 |
| [ADR-079](./079-inventory-movement-ledger.md) | Inventory movement ledger written at the mirror; sale rows from the sale decrement, reservations not movements | Accepted | 2026-10-26 |
| [ADR-080](./080-operator-cost-price-snapshotted-at-ingestion.md) | Operator cost price on variants, snapshotted onto order lines at ingestion; margin on net revenue with explicit gaps | Accepted | 2026-10-29 |
| [ADR-081](./081-frontend-owned-ui-translation.md) | Frontend-owned UI translation in JSON namespaces (Polish and English; Polish default from #3890) | Accepted | 2026-10-29 |
| [ADR-083](./083-commercial-and-physical-order-lines.md) | An order has a commercial line list and a physical line list; the expansion is frozen at ingestion | Accepted | 2026-11-04 |
| [ADR-084](./084-promotions-context.md) | Promotions are their own context; a gift is one benefit kind, not an automation rule | Proposed | 2026-11-10 |
| [ADR-085](./085-connection-archive-hook-port.md) | A plugin may drop its own per-connection state when a connection is archived | Accepted | 2026-11-17 |
| [ADR-086](./086-release-center.md) | Release center is a leaf context with two-scope database state and a catalog of setup steps | Proposed | 2026-11-17 |
| [ADR-087](./087-order-sync-start-and-window-import.md) | Order sync start and window import | Accepted | 2026-11-23 |
| [ADR-088](./088-order-number-scan-opens-a-parcel.md) | An order-number scan opens a parcel, a waybill scan never does | Accepted | 2026-11-30 |
| [ADR-089](./089-bench-back-to-dashboard-for-staff.md) | The bench links back to the dashboard for operator and admin | Accepted | 2026-11-30 |
| [ADR-090](./090-buyer-messages-per-channel-capabilities.md) | Buyer messages are per-channel sub-capabilities with metadata-only storage | Accepted | 2026-12-14 |
| [ADR-092](./092-return-photos-in-postgres.md) | Return photos live in Postgres until a blob store exists | Accepted | 2026-12-21 |
| [ADR-093](./093-firms-own-connections.md) | A sales space owns connections, and one order goes to one shop | Proposed | 2026-12-28 |
| [ADR-094](./094-catalogue-stream-to-shops.md) | A shop connection can follow its master catalogue without an operator's click | Proposed | 2026-12-29 |

> *Dates for pre-trail ADRs (001, 004) are approximate to the month — the underlying decisions predate the project's current git history. Other dates are merge-date of the cited PR.*

> *Reserved numbers: this was previously a hand-maintained log of in-flight number claims, kept to steer authors away from colliding with an open PR - it drifted from reality at least three times in two days (#2050 vs #2056 on `040`; #2066 colliding with three branches on `039`/`040`/`041` at once) because a note can't see a PR opened after it was written. `scripts/check-adr-numbers.mjs` (#2082) now enforces uniqueness mechanically at `pnpm lint` time, against both the local tree and `origin/main`, so this note is no longer needed to prevent a collision — pick the next free number and let the guard catch it if someone else already took it. Historical note: ADR-057 supersedes ADR-017 and ADR-059 supersedes ADR-043 **on acceptance, not on filing** - both older ADRs keep their status until then.*
