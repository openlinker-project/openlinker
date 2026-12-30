# @openlinker/integrations-inpost-vonhalsky

InPost Von Halsky (InPost Buy) adapter for OpenLinker. Von Halsky is the marketplace inside the InPost
Mobile app. This is not the InPost shipping adapter: that one is
[`@openlinker/integrations-inpost`](../inpost/) and uses the ShipX API.

## Status

The package logs in, tests the connection, links the seller's offers to products, writes their stock and
reads orders. It does not create offers yet.

| Property | Value |
|---|---|
| **Adapter key** | `inpost.vonhalsky.v1` |
| **Platform type** | `inpost-vonhalsky` |
| **Capabilities** | `OfferManager` (with `OfferLister`), `OrderSource` (with `SourceOptionsReader`, `RefundSourceReader`), `OrderCancelPreflight` |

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

## Stock

A stock write reads the offer, then sends `PATCH /offers/{offerId}` with the full quantity and the unit that
the offer already has. InPost refuses a quantity without a unit. The 200 answer is the confirmation. A read
in the next second can still show the old value.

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
