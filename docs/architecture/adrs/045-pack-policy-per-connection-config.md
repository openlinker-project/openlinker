# ADR-045: Pack policy as a validated per-connection config pair (flow entity deferred)

- **Status**: Proposed - partly shipped. The validated-config-key shape is accepted and shipped
  for the bench policy `config.packPolicy = { doneCheck, afterDone, shelf }` on the OMS (holder)
  connection (see Amendment, #4387). `verificationMode` / `dispatchGate` stay **not scheduled**:
  the dispatch gate was cut with Wave 2 of the #1032 programme, so no issue implements them.
- **Date**: 2026-08-13
- **Authors**: @piotrswierzy

## Context

The OMS workbench must adapt to different warehouse processes: barcode scan versus manual tick
(a catalogue with missing EANs cannot be fully scanned), and whether an unverified order may still
dispatch.

This ADR originally proposed a named **`OrderFlow`** entity — stage pipeline plus four policy axes
plus a disableable-guard allowlist, assigned per order — modelled on Fluent's `orderType`-in-the-
workflow-identifier and Sterling's process type. A stress test rejected it, on four grounds:

1. **The containment claim was false by its own signature.** The proposed `resolveFlowPolicy(flow,
   line, order)` takes a singular `order`; a multi-order batch has none. `packGrain` is not a policy
   value — it needs a different screen, an ambiguity-resolution algorithm (one scanned EAN matching
   three orders), and a batch entity with claim/release semantics.
2. **The guard allowlist duplicated the axes.** `requireScanVerification` disabled ≡
   `verificationMode: manual`; and `packingSlip: none` with `requirePackingSlipPrinted` enabled is
   representable and means wait-forever.
3. **No versioning.** Flows carried `name/isDefault/isActive` only, so "which process did this order
   go through" resolved to "whatever flow 7 looks like now" — destroying the auditability that
   justified stamping the id.
4. **`orderType` has no referent** — zero occurrences in `libs/core/src`.

## Decision

Ship the two axes that have a real requirement, as a **validated per-connection config pair** on
`Connection.config` (JSONB, no migration, matching the `stockSafetyBuffer` / `pricingRule`
precedent): `verificationMode` (`manual | scan | scan-where-possible`) and `dispatchGate`
(`off | warn | block`). One pure coercer reads both; they are validated together because they are the
one genuinely dependent pair.

Stages stay **global**, as originally designed.

**Defer** `order_flows`, `OrderFlowResolver`, `order_records.flowId`, `packGrain`, `packingSlip`,
`disabledGuards` and `orderType` to the Wave-2 checkpoint, where the premise — several clients
working measurably differently — is either observed or is not.

**The dispatch gate binds only where OL performs the dispatch.** For `ompFulfilled` (the *default*
routing resolution) and `sourceBrokered`, dispatch happens remotely and OL observes it afterwards, so
`block` is unenforceable. Verification is advisory there, and the UI must say so rather than claim a
guarantee it cannot keep.

## Alternatives considered

- **The `OrderFlow` entity**: rejected for now, per the stress test above. Not wrong in principle —
  wrong ahead of its requirement.
- **Independent unvalidated config keys**: rejected — verification and gate are genuinely dependent.

## Consequences

**Pros:** delivers the adaptability actually asked for; no new entity, no referential-integrity
surface, no versioning obligation, no reporting fragmentation.

**Cons / trade-offs:** per-connection, not per-order — one connection cannot run two processes.
Accepted until observed otherwise.

**If the flow entity returns**, these are preconditions, not follow-ups:
- **Version it, and snapshot the resolved definition onto the order.** For a config this small the
  snapshot is cheap and removes both the retention problem and the dangling-order problem.
- **Refuse destructive edits** to a stage that live orders occupy (commercetools' `ReferenceExists`),
  or require an explicit remap (Camunda's mapping-or-reject).
- Every surveyed platform stamps the selection key at creation and none re-evaluates it mid-order.
  The universally-avoided outcome is an order sitting in a status the config no longer contains.

## Amendment (#4387): the bench pack policy

The shape this ADR chose (a validated key on `Connection.config`, JSONB, no migration) is
applied to three bench rules that have a real requirement now, not to `verificationMode` /
`dispatchGate`: `config.packPolicy = { doneCheck, afterDone, shelf }` on the OMS (holder)
connection.

- **`doneCheck`** (`printed | none`, default `printed`): what is checked before "Mark as done".
- **`afterDone`** (`stay | nextMine | nextFree`, default `stay`): what the bench opens after
  "Mark as done".
- **`shelf`** (`hold | report`, default `hold`): what a packer does when a product cannot be found.
  Both options depend on packer write routes owned by the pack bench epic (a hold is
  `@Roles('admin')` and `packerNotes` is read-only today), so this page stores the choice before
  the bench can act on it.
- **Validation lives in the OMS plugin's config shape validator**, registered in
  `createOmsPlugin(...).register(host)` for `OMS_ADAPTER_KEY`, not in `ConnectionService` like
  `autoDispatch`: only the OMS executor uses these keys. An absent key passes (every existing OMS
  connection) and reads as the defaults; an unknown value or sub-key is refused with a named path.
- **Per connection, not per user and not per device.** Two OMS connections can differ. Device
  settings (print mode, auto-print, sound) stay per bench in localStorage (ADR-071).
- **The bench reads the policy from the parcel projection**
  (`BenchParcelView.packingPolicy`), because a packer cannot read a connection, and keeps what it
  read when the parcel opened: a change applies from the next parcel opened.
- **"When the label is bought" is not a new key.** It is `autoDispatch.enabled` (#3340) on the
  holder connection, applied from the next accepted order; the parcel projection reports it as
  the boolean `labelAtAcceptance`, never the size, weight or box.

## References

- Related issues: #1032, #827
- Related ADRs: [ADR-043](./043-order-lifecycle-derived-from-fact-ledger.md), [ADR-012](./012-branch-1-fulfillment-modeling.md)
- Plan: [ANALYSIS-1032-oms-module](../../plans/analysis/ANALYSIS-1032-oms-module.md) § 6K
