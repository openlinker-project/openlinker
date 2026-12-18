# ADR-088: An order-number scan opens a parcel, a waybill scan never does

- **Status**: Accepted
- **Date**: 2026-11-30
- **Authors**: @norbert-kulus-blockydevs

## Context

D11 of the scan-pick-pack spec ([product-spec-oms-wave3b-scan-pick-pack.md](../../specs/product-spec-oms-wave3b-scan-pick-pack.md)) made opening a parcel search-and-select, because OpenLinker prints no barcode and mints no scannable parcel identity. In practice a packer holds a channel printout or a screen showing the order reference, and typing it is slower than scanning it. The v7 bench redesign (#4340) lets the packer scan that reference. The question is which scanned codes may open a parcel, because a wrong open assigns work to a person.

## Decision

- With **no parcel open**, a scanned code that equals exactly one parcel's order reference offers to open it; the packer confirms with Enter. Several matches narrow the list instead of opening anything.
- With **a box open**, nothing changes: the code is a verification scan.
- A **waybill or tracking number never opens a parcel.** It identifies a shipment, not a packing task. The mockup's "no waybill yet" assumption is false when `autoDispatch` buys the label at acceptance, so a waybill can exist before packing and must not be mistaken for a way in.
- OpenLinker still prints no barcode. The scan works from a channel printout or a screen.

## Alternatives considered

- **Keep D11 (search only)**: rejected. It is the slower path on the busiest screen and the order reference is already physically at the bench.
- **Let a waybill open a parcel too**: rejected. A tracking number can map to several works or to a label printed earlier by someone else, so it cannot name one packing task.
- **Open immediately on an exact match**: rejected. A mis-scan would assign a parcel without a deliberate act; Enter keeps it a decision.

## Consequences

**Pros:**
- A packer can start a parcel without typing.
- No new identity is minted and nothing is printed.

**Cons / trade-offs:**
- The test `bench-work-list.test.tsx` (scan does not open) and `scanner-gesture.ts` (opening is exempt from scan handling) change with #4350.
- An order reference that is not unique across channels narrows the list instead of opening; the packer picks.

## References

- Related issues: #4340, #4350, #4375
- Amends: D11 in [product-spec-oms-wave3b-scan-pick-pack.md](../../specs/product-spec-oms-wave3b-scan-pick-pack.md)
