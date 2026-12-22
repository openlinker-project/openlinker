# ADR-061: OL-owned advisory reservations and the `AvailabilityAuthority` capability

- **Status**: Proposed.
  Split from [ADR-058](./058-multi-location-positions-reservations-availability-authority.md) (R1).
- **Date**: 2026-08-21
- **Authors**: @piotrswierzy

## Context

Nothing sits between a master's own decrement and OL's next poll, so a fast-moving item oversells
between syncs. Vendor reservation semantics are mutually incompatible (soft-reallocatable /
time-boxed / hard-committed). ANALYSIS-1032 §6I designed and stress-tested a reservation
mechanism whose *wave* was cut for lacking a close event on `omp_fulfilled`. The five-panel
review (R1) added hard constraints: no `inventory ↔ fulfillment` edge on the ATP path; guards
must persist evidence before the boundary they protect; retries must resume, not reject.

## Decision

**(1)** OL's neutral reservation is a **ledger-recorded, time-boxed, advisory claim on ATP**
(never a decrement; `expiresAt` mandatory), using §6I's mechanism — with three R1 amendments:
the publish-subtraction scope is a **stamped column** (`atpEffect: 'published' | 'diagnostic'`,
written at creation by the ingestion caller that holds the routing outcome — `published` only for
OL-executed orders, so no cross-context read exists and Wave 5's double-subtraction cannot
recur); reserve is **get-or-create** (`ON CONFLICT DO NOTHING` + re-select = success; a differing
quantity is an explicit delta-adjust); expiry is **state-dependent** (the sweep extends — never
releases — a reservation whose order has an open hold or accepted work; expiry against accepted
work surfaces in needs-attention). Consume is a **claim** (`Shipment.reservationConsumedAt`,
conditional, sweep-driven), so a short-circuiting dispatch retry cannot lose it. Adapters declare
fidelity via `ReservationBinding = advisory | time-boxed | hard-committed`; inability to hold is
declared by *not implementing* `AvailabilityHolder`. `InventoryMasterPort.reserveInventory/
releaseInventory` are deprecated in place (ANALYSIS-1032 §5 forbids outright removal).
**(2)** A dispatched `AvailabilityAuthority` capability answers ATP per scope. **Scope claims
live in `Connection.config`** (pure coercer — never a port call, so selection stays pure and
lazy-compatible); the port carries `getFreshness()` (cacheable) and `getAvailability()` (chunked
by OL to the adapter's declared `maxBatchSize`). Resolution falls back to the computed path
(`Σ(available − olReserved[published]) − buffer`) **only for unclaimed scopes**; an ambiguous
claim or erroring authority yields provenance `'unknown'` — **suppress the publish write and
alert** (OL persists no last-published number), bounded by `OL_AVAILABILITY_UNKNOWN_MAX_HOLD_MS`,
then a conservative floor under a distinct provenance value. An exact-scope claimant beats an
enclosing `global` one (overlap ≠ ambiguity). **(3)** The buffer is reclassified as a Control,
applied only when the authority did not apply its own. `InventoryMaster` (stock-fact mirror) and
`AvailabilityAuthority` (promise computation) stay separate capabilities.

## Alternatives considered

- **Shopify's seven-bucket schema**: requires OL to be the on-hand system of record; OL's
  positions are mirrors. The distinction (hold ≠ decrement) is adopted without the buckets.
- **Delegating reservations to the master**: no shipped master has a hold primitive; puts an
  un-idempotent HTTP call on the order-accept path.
- **`getAuthorityScopes()` on the port**: rejected (R1) — forces eager adapter construction and
  makes the "pure" selection fallible on the publish hot path.

## Consequences

**Pros:** the oversell window closes at ingestion on OL-executed paths; shortfalls are named
facts; a DOMS or 3PL answers ATP per scope with declared fidelity and bounded blast radius.
**Cons:** `olReservedQuantity` is denormalised (reconciler required); the `'unknown'` floor is a
deliberate underselling trade-off, stated rather than hidden.

*Reversal gate (prose-only):* an oversell traced to a topology where reservations are diagnostic-only
re-opens the scoped-subtraction rule; a master adapter that can implement a hold primitive
un-defers `MasterReservationWriter`.

## Amendment (#3453): OpenLinker now lowers the master's own stock for a routed sale

Decision (1)'s `never a decrement` binds the **hold** — that rule is unchanged, and nothing here
touches `reservations`. What moved is the premise underneath it
(`architecture-overview.md`: *"OpenLinker does not own on-hand stock"*): with the OMS routing an
order, the order is never created in the product master, so the master's own order flow never
lowers its stock for the sale. OpenLinker now does, once per routed work line, through the
master's own `InventoryMasterPort.adjustInventory` — under the master's own authority, exactly as
if its own checkout had done it. The advisory hold stays exactly what it was: a promise OL makes
on ATP, never on-hand stock. The decrement is a durable, at-most-once write (Postgres-claimed
before the boundary), and is the thing that finally lets a routed order's hold be consumed
(`#3480`) rather than double-subtracting ATP for the life of the order.

## Amendment (#3475): a second reader of the same ledger, partitioned by location

`AvailabilityScope`'s `location` arm still throws, and that is unchanged: a variant-keyed sum
dressed up as one location's answer is the oversell this ADR exists to prevent. The fulfilment
router, however, chooses between locations, so it needs the question answered per
`(location, variant)`. `ReservationLedgerReaderPort.sumReservedByLocation` answers exactly that and
nothing else - same predicate as `sumReservedByVariantIds` (`held`, bound `atpEffect`, live
position), grouped by position instead of collapsed to the variant, located positions only. It is
exposed to the router as `IInventoryQueryService.listPublishedReservedByLocation`, which fixes the
stamp to `published`. Two rules follow from the routed order's own lifecycle. The router subtracts
**published holds only, never unshipped `FulfillmentWork` lines**: the hold stands in for the
units until the sale decrement settles (#3453), after which the master's own quantity is already
lower, so a work line - which outlives the hold until the parcel ships - would count them twice.
And the order being placed is **left out of its own sum** (`excludeOrderRecordId`), because its
hold is written before routing runs (#3480) and would otherwise make the last unit look promised
to the very order claiming it. A ledger read that fails fails the routing - it is never read as
zero.

Two limits are stated rather than hidden. **Each unit is not subtracted exactly once.**
`InventorySaleDecrementService` consumes the hold before it rewrites the mirror, so between those
two writes the units are in neither term and a concurrent route can allocate them; and when the
master reports no resulting quantity the mirror is not lowered until the next stock sync, so the
router routes on units that no longer exist until then. Consuming first is right for the publish
path (#3480) and is the unsafe order for this reader; closing it (for example, keeping the hold
when the master reports no quantity) is not done here. **The subtraction does nothing where it is
most needed.** A variant resolving to more than one live position raises
`AmbiguousReservationPositionError` and writes no hold (the #2628 known limitation), and a
multi-location install is exactly where the router chooses between locations - so on such an
install nothing is subtracted for that variant. A spec that shows the router steering to the
location whose stock is not promised exercises the reader with a ledger state the write path
cannot yet produce for that shape.

## Amendment (#3483, 2026-10-01): OL never computes a local decrement; it asks the master and writes back the master's answer

The decision that a reservation "never decrements `availableQuantity`" stands. What this amendment
adds is the rule for the one thing that *does* have to lower stock: the sale itself.

Under the OL-OMS posture an OL-executed routed order is no longer mirrored into the product master
as an order (see the DESIGN §5.5 amendment). The master would therefore never learn the stock left,
and OL cannot compute it locally, because `inventory_items` is a mirror that every master sync
rewrites: an OL-side decrement would vanish at the next tick and the number published to the
marketplace would drift back up. So for an OL-executed routed order OL **requests a decrement at the
master**, one `adjustInventory(-q, reason = order_sale, key = sale:{ownerConnectionId}:{workId}:{lineId})`
per work line, on the product master that owns that line (#3453). When the master has answered, OL
writes **the master's own resulting quantity** to `inventory_items` through `setInventory`, which
also publishes it to the marketplaces. That write-back is allowed and required; what is ruled out is
OL subtracting the sold units from the mirror itself. The master stays the authority for
on-hand stock; the request is idempotent under the #2368 key contract, and cancellation reverses it
with `order_sale_reversal` under its own key, `sale-reversal:{ownerConnectionId}:{workId}:{lineId}`,
and only for the decrements that actually applied (#3479).

The ledger and the decrement describe the same units, so available-to-promise must count them once
(#3480). The `diagnostic` stamp is unaffected: it applies where OL does not execute, and there OL
requests no decrement at all.

## Amendment (#3606, 2026-11-04): reservations are per component, all or nothing per bundle line

A reservation is one row per `(orderRecordId, orderLineId, inventoryItemId)`. With bundles ([ADR-083](./083-commercial-and-physical-order-lines.md)), `reserveOrderInventory` reads the frozen physical list, so a bundle line holds one reservation per component, with quantity equal to bundle quantity times component quantity and `orderLineId` `{lineId}~c:{variantId}`. Quantities are aggregated per component first, so the partial unique index never sees a duplicate key.

The claim stays one call, so the all-or-nothing rollback already covers a bundle: if one component cannot be held, no component of that bundle line is held, and the shortfall names the limiting component. `narrowForOrder` takes the component line ids of an edited bundle line and a target of bundle quantity times component quantity. `inventory-sale-reversal` gives stock back per component line.

Availability of a bundle variant is not a stored position. `getPromisableQuantities` answers it as the minimum over components of floor(component ATP / quantity), with provenance `unknown` if any component is unknown (never `0`), and a stale component pauses the bundle through the existing #1689 primitive. A change to a component's ATP also enqueues propagation for the bundles that contain it. A gift slot inside a bundle reserves like any other component.

## References

- Related ADRs: [ADR-058](./058-multi-location-positions-reservations-availability-authority.md), [ADR-028](./028-order-cancellation-stock-restore.md), [ADR-052](./052-independently-assignable-fulfillment-authorities.md), [ADR-062](./062-trust-posture-authority-holding-capabilities.md)
- Design doc: [DESIGN-oms-authority-model](../../plans/analysis/DESIGN-oms-authority-model.md) §4
- Review record: [REVIEW-oms-authority-model](../../plans/analysis/REVIEW-oms-authority-model.md)
