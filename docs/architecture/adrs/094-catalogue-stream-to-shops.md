# ADR-094: A shop connection can follow its master catalogue without an operator's click

- **Status**: Proposed
- **Date**: 2026-12-29
- **Authors**: @AntekWozniakBlocky

## Context

Until now every shop publish started with an operator in the wizard. A product that appeared in the master later, or a changed description, stayed out of the shop until somebody repeated the wizard. A seller who moves a catalogue from Base to a shop publishes thousands of products by hand, and again after each change (#4710).

A shop also has a life of its own: it sells, and its owner hides products. A job that repeats what a click does would put sold units back on sale and show hidden products again.

## Decision

`Connection.config.catalogueStream = { enabled, status }`, off by default, makes OpenLinker publish the products of `masterCatalogConnectionId` to that shop through the same enqueue service the wizard uses.

- The master owns the content: name, description, price, photos, attributes and category. A variant is sent when a fingerprint of OpenLinker's own copy of that content changes.
- The shop owns stock and visibility. A stream publish carries `keepShopState`, so both are written only on a record the call creates.
- The opening stock comes from OpenLinker's own positions, then from the master (its `InventoryMaster` read when it keeps stock, else `OpeningStockReader`), then it is 0. The master is asked because a new product reaches the catalogue before its first stock sync. A failed read is retried, never read as 0.
- A product that was in the shop before the setting was turned on is left alone until the master changes.
- A refused variant waits for a change of content or for the operator's "send again".
- The shop plugin declares its support in the manifest (`acceptsCatalogueStream`). WooCommerce and Shopify do.

## Alternatives considered

- **Publish on the master's change event**: rejected. Not every master sends events, and a lost one would never be repaired. The pass compares states, so it repairs itself.
- **Write stock on every publish, as the wizard does**: rejected. The shop's own sales would come back as stock.
- **Open every product with 0**: rejected by the product owner. The product would be visible and nobody could buy it.
- **Store the fingerprint on `listing_creation_records`**: rejected. That table has a row per attempt, and a product adopted from the shop has none.

## Consequences

**Pros:**
- One publish path. Mappings, rules and prices act as they do in the wizard.
- An unchanged catalogue costs local reads and starts no job.

**Cons / trade-offs:**
- A sale in the shop is not reported to a master that OpenLinker only reads. Selling the same units in both places needs a stock sync, which this is not.
- A changed attribute mapping or rule, a changed category mapping and a changed weight do not change the fingerprint. Such a product is sent when its content changes.
- A product deleted in the shop is created again when it changes in the master.
- A product that is in the shop and has no mapping is added a second time, or refused for its SKU. The operator links it first, on the "Products in the shop" tab of the connection (#4729).

## References

- Related issues: #4710, #4709, #4711, #4729
- Related ADRs: [ADR-024](./024-destination-listing-capabilities.md), [ADR-048](./048-incremental-catalog-replication.md), [ADR-072](./072-recurring-price-propagation.md)
- Primary doc section: [docs/architecture-overview.md](../../architecture-overview.md) § 6 Listings (Offers)
