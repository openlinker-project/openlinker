# ADR-093: A sales space owns connections, and an account can send its orders to one shop

- **Status**: Proposed
- **Date**: 2026-12-28
- **Authors**: @norbert-kulus-blockydevs

## Context

A connection has no owner. Flows that need another connection pick it from the whole install: an order is created in **every** active `OrderProcessorManager` connection except its source, a document can be issued by any active issuer, every carrier is offered to every channel. That is fine for one shop. A warehouse serving two companies would see an order of company A created in the shop of company B.

The connections page (#4667) shows, per sales account, one shop, one carrier and one invoicing program. It must not show a way the system does not take.

## Decision

**Ownership.** A new context `sales-spaces` owns the concept `SalesSpace` ("przestrzeń sprzedaży" / "sales space" on screen). It is not called a firm: one company can have several, for example one per brand, and one warehouse can serve several sellers. The first version of the code said `Firm`; migration `1968495000000` renamed the tables, columns and stored codes before any release carried them.

**Colour.** Every sales space has a colour (`salesSpaces.color`): the first free one of twelve, then any the operator picks. It marks the sales space's connections on the orders pages. The orders list and its counts can be narrowed to one sales space (`?salesSpaceId=`); the repository reads `connections` by table name for that, as ADR-036 allows.

1. A connection belongs to at most one sales space. A connection with `ShippingProviderManager` can also be **shared** with other sales spaces.
2. Orders, products, labels and documents never pass between connections of different sales spaces, except through a shared carrier. A cross-sales-space link is refused when it is written.
3. With two or more sales spaces, a connection without a sales space exchanges nothing. Nothing is guessed: the state is visible and has a repair action ("nie wiadomo, czyje to konto").
4. The OMS connection (`platformType: 'openlinker'`) is install-wide. It belongs to no sales space and is not drawn on the page.
5. Existing connections move into one default sales space whose name is null, shown as "Moja przestrzeń" / "My space". A migration does not know the reader's language, so it stores no name.

**One order, one shop.** The destination of an order is decided in this order:

| Case | Destination |
|---|---|
| The OMS router named destinations | those, within the sales space |
| "Bez sklepu" was chosen on the connections page | none |
| Nobody asked for one shop (no `config.orderDestination: 'one-shop'`) | every shop, as before this ADR, within the sales space |
| One shop, and the account names it (`config.masterCatalogConnectionId`) | only that shop |
| That shop is switched off or broken | none; the order waits with a visible reason and goes by itself once the shop works (`orders.awaitingShop.resume`), never elsewhere |
| The named source of products cannot take orders (for example Amazon) | as before this ADR, within the sales space |
| One shop, and the order was placed in a shop that is its own source of products | none, it stays there |
| No choice (also the old `''` and `catalogueMode: 'none'`) | as before this ADR, within the sales space |

**An update takes no orders away.** `masterCatalogConnectionId` is older than this rule and only said where products come from. Reading it as "orders go there and nowhere else" would stop the orders of a second shop, or the ZK in Subiekt GT, on the day of an update. So "one shop" is its own mark. New sales accounts get it when they are created, except shops: a shop names no other shop, so its own orders would reach nobody, not even Subiekt GT. An account that was there before gets it only when an operator ticks "Orders only to this shop" (`PUT /connections/:id/service-choices`, `onlyToShop`), and can untick it. Picking a shop sets the mark by itself only when no other shop of the sales space would lose the orders. The page names the other shops that get the orders of an account.

Subiekt GT is a shop here like any other: with the one-shop mark it receives orders (ZK) only when it is the named shop, not because it issues the documents.

The map and the order sync call the same function.

## Alternatives considered

- **One install per company**: rejected. A shared carrier contract, one bench and one operator login are the reason warehouses ask for this.
- **A `tenantId` on every table**: rejected. Orders, documents and shipments already name their connection, so the sales space follows from it. A second copy could disagree.
- **Keep sending each order to every shop of the sales space**: rejected for new accounts. Two copies of a sale mean stock taken twice.
- **Turn one shop on for existing accounts too**: rejected by the owner. A shop would stop getting orders without anybody deciding it.
- **Hold orders of accounts with no choice**: rejected. Orders would stop on the day of the update.

## Consequences

**Pros:**
- Companies can share one install without mixing data.
- What the page shows is what happens.

**Cons / trade-offs:**
- An existing account and a new one in the same sales space can work differently: the old one sends to every shop, the new one to its own. The page says which.
- A new account in a sales space with a shop and Subiekt GT gets no ZK, so the bridge creates no WZ from it unless Subiekt releases the goods by itself. Unticking "Orders only to this shop" brings the ZK back.

Orders already sent to several shops stay there and keep getting status updates. An order that a choice put in one shop stays in it for good (`order_records.sentToChosenShop`), also after the choice is changed or cleared. A failed entry of a shop that no longer gets the order is removed at the next sync of that order.

**Choices of an account (#4674).** The carriers and document issuers chosen on the page are stored on the account (`config.serviceChoices`) next to its shop, so one save changes all of them or none. They are defaults: a shipping rule for the exact delivery method and every sales-document rule still win, and so do a net price, two matching rules and a country set to hold. A choice stands above the last row of a country. It is not written as a sales-document rule: such a rule would collide with the operator's own rules and hold the order.

The kind of delivery (locker or courier) is read off the order: a chosen point is a locker, a street delivery is a courier, and a method that is neither has no kind and keeps today's fallback. A choice is filled in on its own only when a new connection is involved and it is the only candidate; connections that were already there are never paired silently.

Moving a connection to another sales space is refused while a saved link joins it to a connection of a third one. A document job queued before the move still runs with the issuer it names.

**Packers (#4667).** A packer packs for every sales space until an admin gives them a list (`users.pack_sales_space_ids`; `NULL` is all, also the ones added later). An order belongs to the sales space of its source connection, and an order of a connection in no sales space is closed to a limited packer. The OMS connection is in none, but it brings in no orders, so no order is lost by that. The list filters inside the worklist query, and one guard stands before every bench route that names a parcel. A deleted sales space leaves a packer with less, never with everything. A parcel assigned to the packer stays open to them, so a started one can be finished; the ones nobody has started are handed back when access is taken away. Other roles see everything, and for them a sales space is only a filter.

**A packer is not told the origin (#4667).** `HideOriginInterceptor` on the bench controllers takes the channel, the sales space and the connection names out of every answer to the `packer` role. The order number and the delivery method stay, because the packer needs them, and they can hint at the marketplace.

**Known limits:** no user access per sales space outside the pack bench (a packer's returns screens are not limited), no analytics per sales space, and `email_fallback` still joins one buyer across sales spaces.

**Migration path:** `connections.salesSpaceId` is nullable. One migration creates the default sales space and assigns every connection except the OMS. An empty install gets no sales space.

## References

- Related issues: #4667, #4669, #4670, #4671, #4674
- Related ADRs: [ADR-002](./002-capability-ports-with-sub-capabilities.md), [ADR-012](./012-branch-1-fulfillment-modeling.md), [ADR-041](./041-sales-document-routing-policy.md), [ADR-055](./055-oms-as-credentialless-connection-plugin.md)
- Mockup: [docs/plans/mockups/connections-one-page](../../plans/mockups/connections-one-page/README.md)
- Primary doc section: [docs/architecture-overview.md](../../architecture-overview.md) § 34 Sales spaces
