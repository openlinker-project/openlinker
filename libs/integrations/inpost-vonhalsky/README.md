# @openlinker/integrations-inpost-vonhalsky

InPost Von Halsky (InPost Buy) adapter for OpenLinker. Von Halsky is the marketplace inside the InPost
Mobile app. This is not the InPost shipping adapter: that one is
[`@openlinker/integrations-inpost`](../inpost/) and uses the ShipX API.

## Status

The package logs in, tests the connection, creates offers, links the seller's own offers to products, writes
their stock, price and content, reads their live status, and reads orders.

| Property | Value |
|---|---|
| **Adapter key** | `inpost.vonhalsky.v1` |
| **Platform type** | `inpost-vonhalsky` |
| **Capabilities** | `OfferManager`, with `OfferLister`, `OfferQuantityBatchUpdater`, `PendingQuantityAckReconciler`, `OfferFieldUpdater`, `OfferCurrencyDeclarer`, `OfferStatusReader`, `OfferStockRestorer`, `OfferCreator`, `CategoryBrowser`, `CategoryPathReader`, `CategoryParametersReader`, `TaxonomyIdentityProvider`, `EanCategoryMatcher` and `CatalogProductReader`; `OrderSource`, with `SourceOptionsReader`, `RefundSourceReader` and `OrderCancelPreflight` |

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

## How an offer is created

Each variant is one offer. `POST /offers` runs in the background and returns an offer id at once.

**InPost has no idempotency key, and it accepts two offers with the same `externalId`.** So OpenLinker writes
the variant id into `externalId` and looks for it before every create:

1. The table `inpost_vonhalsky_listing_attempts` holds the newest attempt for each variant. OpenLinker writes
   the row before it sends the create. It deletes the row only when InPost certainly did nothing.
2. After a lost answer, OpenLinker reads the offer events back to the attempt. They name an offer that the list
   does not show yet. InPost keeps events for 72 hours.
3. OpenLinker then looks through the whole offer list, because InPost has no filter for `externalId`. The ids
   stay in the memory of the process, so the next variant of a batch reads only the end of the list.
4. When a look-up fails, nothing is created.

| InPost has | OpenLinker does |
|---|---|
| No offer for the variant | Creates one |
| `PUBLISHED` or `SOLDOUT` | Uses it and changes nothing |
| `PENDING`, no errors | Waits for InPost |
| `PENDING` with validation errors | Sends the corrected product to the same offer |
| `CLOSED`, same EAN | Changes it and reopens it |
| `CLOSED`, another EAN | Creates a new offer, because InPost never changes an EAN |
| `REJECTED` | Creates a new offer, because InPost refuses every write to it |
| Nothing yet, but an answer was lost less than 15 minutes ago | Refuses, and asks to try again later |

### What an offer needs

OpenLinker checks these before the first request and reports every problem at once:

- a title of at most 150 characters;
- a description in Polish, from 100 to 100 000 characters. The minimum is not in InPost's specification. InPost
  accepts a shorter text, and then holds the offer with `PRODUCT_DESCRIPTION_NOT_VALID`;
- an InPost category, and its required attributes;
- a brand, and an EAN or a manufacturer number (MPN);
- a tax rate in percent. InPost documents no value for `zw`, `np` and `oo`, so OpenLinker refuses them;
- at least one image with a public `https` address. InPost downloads the image. At most 20 are sent;
- a price in PLN.

InPost has no drafts and no bundles, so OpenLinker refuses both. The brand and the MPN are not category
attributes at InPost. OpenLinker shows them as the parameters *Marka* and *Numer producenta (MPN)* of every
category, so the operator or an attribute rule can fill them.

The description goes out as plain text, one paragraph per line. InPost's specification names no HTML.

Product safety data (GPSR) goes out only as the product states it. InPost needs the producer's email, so a
producer without one is left out. InPost has no field for an importer or for certificate names.

### Until InPost shows the offer

InPost answers 404 for a new offer for up to some minutes. For 15 minutes after the create, OpenLinker reports
the offer as *Activating*. If the background command failed, OpenLinker shows InPost's reason.

## Categories

One call returns the whole tree, about 9 000 categories. Stage and production have different category ids, so
OpenLinker keeps two trees: `inpost-vonhalsky:stage` and `inpost-vonhalsky`. The attributes of a category stay
in the shared cache for a day.

`GET /offers/hint` finds the category of an EAN that InPost already knows. InPost attaches the offer to that
product by the EAN, and it has no field for a product id.

## How offers are matched

The `inpost-vonhalsky-offers-sync` task runs every 30 minutes. It reads the whole offer list and links each
offer to a variant. `OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED=false` in the worker's environment
turns it off.

- Only `PUBLISHED`, `SOLDOUT` and `PENDING` offers are linked.
- OpenLinker compares the offer's `externalId` with the variant SKU first, and then the EAN.
- A SKU or an EAN that two variants share links nothing.
- An offer that OpenLinker created has the variant id as its `externalId`. It is linked at the create.
- The SKU that InPost returns is not used. InPost can attach an offer to an existing product card, and then
  the SKU can belong to another seller.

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

## Price and content

A price change sends `PATCH /offers/{offerId}` with the price only. InPost refuses a price without the tax
rate, so the offer's own tax rate and container deposits go back unchanged. The price must be in PLN. A `CLOSED` or
`REJECTED` offer gets no price. OpenLinker reports it as frozen and still updates the other offers of the product.

A change of the title, the description or the tax rate goes to the same call, and the limits of a new offer
apply. InPost recommends to close a published offer first, then change it and reopen it. OpenLinker changes the
open offer: a close and a reopen are two background commands, and a failure between them would take the offer
off sale. A `CLOSED` or `REJECTED` offer refuses such a change with a message, and nothing is written.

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
| 404 or `CLOSED`, up to 15 minutes after a create or a reopen | Activating |
| `REJECTED` | Inactive, with the rejection reasons |

## Scheduler switches

Set a variable to `false` in the worker's environment to turn a task off.

| Task | Variable |
|---|---|
| Offer link | `OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED` |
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
- **SKU**: the line shows the offer's `externalId`, except for an offer that OpenLinker created. InPost's own `sku` can belong to another seller.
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
