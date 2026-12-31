# @openlinker/integrations-inpost-vonhalsky

InPost Von Halsky (InPost Buy) adapter for OpenLinker. Von Halsky is the marketplace inside the InPost
Mobile app. This is not the InPost shipping adapter: that one is
[`@openlinker/integrations-inpost`](../inpost/) and uses the ShipX API.

## Status

The package logs in, tests the connection, links the seller's offers to products, writes their stock and
price, reads their live status, and reads orders. It does not create offers yet.

| Property | Value |
|---|---|
| **Adapter key** | `inpost.vonhalsky.v1` |
| **Platform type** | `inpost-vonhalsky` |
| **Capabilities** | `OfferManager`, with `OfferLister`, `OfferEventReader`, `OfferQuantityBatchUpdater`, `PendingQuantityAckReconciler`, `OfferFieldUpdater` (price only), `OfferPriceBatchUpdater`, `OfferCurrencyDeclarer`, `OfferStatusReader` and `OfferStockRestorer`; `OrderSource`, with `SourceOptionsReader`, `RefundSourceReader` and `OrderCancelPreflight` |

## Setup

The [setup guide](./docs/setup-guide.md) is for the seller: the application in the Merchant Portal, the form
in OpenLinker, the offer link, the stock reserve, orders and the shipping rule. This section is the reference.

The form in the OpenLinker UI is `/connections/new/inpost-vonhalsky`. It creates the connection with
`POST /v1/connections`:

**Credentials**:

```json
{ "clientId": "<client id>", "clientSecret": "<client secret>" }
```

**Config**:

```json
{ "environment": "stage", "organizationId": "<Organization ID>" }
```

| Field | Values | Notes |
|---|---|---|
| `environment` | `"stage"` \| `"production"` | Selects the API host and the login host. A connection cannot name a host itself. |
| `organizationId` | UUID | The *Organization ID* from the Merchant Portal. |
| `masterCatalogConnectionId` | UUID, optional | The connection that owns the product catalog. |
| `rateLimit` | optional | InPost publishes no limits, so the plugin sets no default. |

## Test connection

*Test connection* logs in and reads one order. It does not keep the order.

| Result | Cause |
|---|---|
| Unauthorized | InPost refused the client ID or the client secret. |
| Misconfigured | The keys are correct, but they have no access to this organization. |
| Missing permissions | InPost refused the scopes at login (`invalid_scope`), or the application does not have `api:orders:read`. |

The test does not check the write scopes. InPost shows a missing write scope only when OpenLinker
writes.

## How offers are matched

The `inpost-vonhalsky-offers-sync` task runs every 30 minutes. It reads the whole offer list and links each
offer to a variant. `OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED=false` in the worker's environment
turns it off.

- Only `PUBLISHED`, `SOLDOUT` and `PENDING` offers are linked.
- OpenLinker compares the offer's `externalId` with the variant SKU first, and then the EAN.
- A SKU or an EAN that two variants share links nothing.
- The SKU that InPost returns is not used. InPost can attach an offer to an existing product card, and then
  the SKU can belong to another seller.

### Offer events

The `inpost-vonhalsky-offer-events-sync` task runs every 5 minutes. It reads the offer events since its cursor
(`inpost.offers.lastEventId`) and links the offers that they name, with the same rules as the full scan. So an
offer that the seller adds or changes in the InPost panel is linked before the next full scan. Without a new
event the task makes one call.

- InPost lists the newest event first, pages only backwards and keeps an event for 72 hours. The task reads
  back to its cursor, at most 1 000 events per run. When more came, the oldest of them are left to the full scan.
- The task links at most 30 offers per run, the oldest first, and then continues at once from where it stopped.
- An event carries only the offer id and its `externalId`, so the task reads the offer. InPost does not show a
  new offer for about 2 minutes. Such an offer is linked by the `externalId` of its event, unless its newest
  event is `CLOSED` or `REJECTED`.
- A cursor older than 72 hours is not paged through, because the events after it can be gone. The task logs a
  warning, starts from the newest event and leaves the rest to the full scan. The first run starts from the
  newest event too.
- A batch stock change and a sale send no offer event (#4658, E46 and E56). The events change only the links:
  the status, price and stock that OpenLinker shows come from the status sync.
- Not checked on Stage yet: the events of an offer that the seller changes in the panel. The paging follows the
  specification.

## Stock

Every stock write reads the offer first and sends the full quantity with the unit that the offer already
has. InPost refuses a quantity without a unit. A `CLOSED` or `REJECTED` offer gets no write, and the write is
reported as failed.

| | One offer | Two or more offers |
|---|---|---|
| Call | `PATCH /offers/{offerId}` | `PATCH /offers/stocks`, at most 100 offers per call |
| Proof | The answer shows the changed offer | A later read of the offer |

One invalid item makes InPost refuse the whole batch. OpenLinker then sends the offers of that batch one by
one, so only the invalid one fails.

### Why a batch write is read back

InPost answers a batch write with one command id per offer. **A command that ends as `SUCCESS` proves
nothing.** It ends the same way for an offer that does not exist. A batch stock change also sends no offer
event and does not move `updatedAt`. Only a read of the offer proves the write.

The table `inpost_vonhalsky_stock_writes` holds the newest expected quantity of each offer. A newer write
replaces it. The `inpost-vonhalsky-stock-readback` task runs every 2 minutes, reads the offers whose write is
still open, and compares:

| InPost shows | Result | Meaning |
|---|---|---|
| The same quantity | `confirmed` | The write is proven. |
| More units | `failed` | A sale cannot raise the stock, so the write did not land. |
| No such offer | `failed` | |
| Fewer units | `lower` | InPost lowers the stock by itself at a sale. OpenLinker cannot tell a sale from a lost write here, so it reports neither a success nor a failure. The offer cannot sell too many units. |

`failed` and `lower` are written to the worker log with the offer id, the numbers and the reason. The reason
says when the quantity is the same as before the write, because that is the sign of a lost write.

A difference counts only 60 seconds after InPost accepted the write, or 10 minutes after a write that InPost
never answered. OpenLinker does not repeat a write by itself: a repeat after a sale would offer units that
are already sold.

### Refunds

InPost does not give the units back to the offer after a refund. When the order is cancelled in OpenLinker,
OpenLinker writes the current quantity to the offer.

## Price

Every price write reads the offer first. The price must be in PLN, with at most two decimals. A `CLOSED` or
`REJECTED` offer gets no price. OpenLinker reports it as frozen and still updates the other offers.

| | One offer | Two or more offers |
|---|---|---|
| Call | `PATCH /offers/{offerId}` with the regular gross price, the offer's own tax rate and its container deposits | `PATCH /offers/prices` with the amount only, at most 100 offers per call |
| Proof | The answer shows the changed offer | A later read of the offer |

Core sends many prices in one call when several price changes for the connection wait in the queue. The
first job takes up to 50 of them (`OL_PRICE_APPLY_DRAIN_BATCH_SIZE`, 1 turns this off) and settles each one
as if it had run alone.

When InPost refuses the batch call, OpenLinker sends its offers one by one. The worker log says so once per
connection.

The table `inpost_vonhalsky_price_writes` holds the newest expected price of each offer, in grosze. A newer
write replaces it, and a late answer or read of the older one changes nothing. The
`inpost-vonhalsky-stock-readback` task settles the open prices in the same pass as the open quantities:

| InPost shows | Result |
|---|---|
| The same regular price (`grossPrice`) | `confirmed` |
| Another price, or no such offer | `failed`, with the reason in the worker log |

Nothing on InPost changes the regular price by itself, so a different price is a failure. The reason says when
the price is the same as before the write. A promotion changes only the final price, not the regular one. The
price change in OpenLinker is already accepted when the batch is sent, so a failed read-back does not reopen it.
Change the price again or check the offer in the InPost panel.

**Not checked on Stage yet:** the batch price write through OpenLinker. The spike sent one batch price call on
Stage by hand (it worked, and a batch item for an unknown offer also ended as `SUCCESS`).

A change of the title, the description or the tax rate is refused with a message, and nothing is written.

## Offer status

The `inpost-vonhalsky-offer-status-sync` task runs every hour. It also stores the price and the quantity that
InPost shows.

| InPost | OpenLinker |
|---|---|
| `PENDING`, no errors | Activating |
| `PENDING` with validation errors | Inactive, with the errors |
| `PUBLISHED` | Active |
| `SOLDOUT` | Inactive, without errors |
| `CLOSED` | Ended |
| `REJECTED` | Inactive, with the rejection reasons |

## Scheduler switches

Set a variable to `false` in the worker's environment to turn a task off.

| Task | Variable |
|---|---|
| Offer link | `OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED` |
| Offer events | `OL_INPOST_VONHALSKY_OFFER_EVENTS_SCHEDULER_ENABLED` |
| Stock read-back | `OL_INPOST_VONHALSKY_STOCK_READBACK_SCHEDULER_ENABLED` |
| Offer status | `OL_INPOST_VONHALSKY_OFFER_STATUS_SYNC_SCHEDULER_ENABLED` |

## Orders

The `inpost-vonhalsky-orders-poll` task runs every 5 minutes. InPost has no webhooks, so this task is the only
way that orders come in. `OL_INPOST_VONHALSKY_ORDERS_POLL_SCHEDULER_ENABLED=false` in the worker's environment
turns it off.

- **Which orders**: InPost lists only paid orders, and it accepts a paid order by itself. OpenLinker imports
  `ACCEPTED` orders. `REFUSED`, `REJECTED` and `CANCELED` cancel the order in OpenLinker. An order with
  another status is not imported.
- **Paging**: the list has only `limit` (at most 30) and `offset`. After each page the time window moves to
  the newest order of that page. The next poll starts 15 minutes before the last complete one, by
  the worker's own clock. A worker clock that runs more than 15 minutes ahead loses orders without an error, so
  keep it synchronized. A repeated order has the same event key, so it is not imported again.
- **Lines**: InPost sends one line for each unit, without a line id. OpenLinker counts equal units and builds
  the line id from the offer and the final price: `{offerId}:{price in grosze}`.
- **Email**: `delivery.email` is a hash, and it is new for every order. InPost links the parcel to the order
  by it, so OpenLinker passes it on unchanged. Mail to this address reaches the buyer. OpenLinker sees each
  order as a new customer.
- **Addresses**: for a locker order, `delivery.address` is the address of the locker. The buyer's document
  uses the invoice address, or the customer address when there is no invoice request.
- **Tax id**: a foreign `taxIdPrefix` is put in front of the number. `PL` is left out, because KSeF reads a
  Polish number by its ten digits.
- **SKU**: the line shows the offer's `externalId`. InPost's own `sku` can belong to another seller.
- **Cash on delivery**: not seen on Stage yet. If InPost hides such an order as unpaid, OpenLinker does not
  import it.
- **Closed orders**: not confirmed on Stage yet. OpenLinker expects that the default list still returns an
  order after it becomes `REFUSED`, `REJECTED` or `CANCELED`. If InPost drops it, a cancellation in InPost is
  not seen and a page of the order import can skip an order. The statuses must then be requested explicitly.
- **No ship-by date**: the API returns only the delivery date for the buyer.
- **Refunds**: the order does not show a refund. OpenLinker reads the refund list. Only `refundPaymentStatus`
  `REFUNDED` proves that the money went back.

InPost has no call to cancel an order or to report a dispatch. Before a cancel, OpenLinker reads the refunds of
the order:

| Refunds of the order | Cancel in OpenLinker |
|---|---|
| Settled refunds cover the whole order | Allowed |
| A refund is still `NEW` | Refused: wait for the refund |
| Anything else | Refused: refund the order first |
| InPost does not answer, or a refund cannot be read | Refused, and nothing changes |
| *Order source* is off, the connection is off, or InPost refuses the keys | Refused: fix the connection first |

## Tokens

- A token lives about 10 minutes. There is no refresh token, so OpenLinker logs in again.
- The token stays in the memory of the process. OpenLinker does not write it to the database or to Redis.
- When InPost refuses the keys during a job, the connection changes to *needs re-authorization*.

## Rules for adapter code

- Every call goes through `buildVonHalskyClient`. It uses the rate-limited transport of the connection.
- InPost has no idempotency keys. A write with a lost answer or a 5xx answer throws
  `VonHalskyAmbiguousWriteException`, and the job runner does not repeat it. Pass `idempotent: true` only
  for a write that is safe to send twice, for example an absolute stock value.
- The client repeats a read after a network failure, 500, 502 or 504. A 429 or a 503 goes to the job
  runner, which waits without using a retry attempt.
- Most offer writes run in the background and return a command id. `VonHalskyOfferCommandReader` reads
  the command. `finished` means that InPost processed the command. Read the offer to confirm the result.
  InPost forgets a command after 24 hours.
