# @openlinker/integrations-inpost-vonhalsky

InPost Von Halsky (InPost Buy) adapter for OpenLinker. Von Halsky is the marketplace inside the InPost
Mobile app. This is not the InPost shipping adapter: that one is
[`@openlinker/integrations-inpost`](../inpost/) and uses the ShipX API.

## Status

The package logs in, tests the connection, links the seller's offers to products, writes their stock and
price, reads their live status, and reads orders, returns and claims. It can send refunds when you turn that on.
It does not create offers yet.

| Property | Value |
|---|---|
| **Adapter key** | `inpost.vonhalsky.v1` |
| **Platform type** | `inpost-vonhalsky` |
| **Capabilities** | `OfferManager`, with `OfferLister`, `OfferQuantityBatchUpdater`, `PendingQuantityAckReconciler`, `OfferFieldUpdater` (price only), `OfferCurrencyDeclarer`, `OfferStatusReader` and `OfferStockRestorer`; `OrderSource`, with `SourceOptionsReader`, `RefundSourceReader`, `RefundFeedReader`, `RefundPaymentReader`, `ReturnSourceReader`, `ReturnDecliner`, `ComplaintResponder`, `BuyerReturnCommentReader` and `OrderCancelPreflight`; with `refundsThroughInpost` also `RefundExecutor` and `RefundPaymentRetrier` |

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
| `refundsThroughInpost` | `true` \| `false`, optional | Default `false`. `true` sends real money: see [Refunds from OpenLinker](#refunds-from-openlinker). |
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

A price change sends `PATCH /offers/{offerId}` with the price only. InPost refuses a price without the tax
rate, so the offer's own tax rate and container deposits go back unchanged. The price must be in PLN. A `CLOSED` or
`REJECTED` offer gets no price. OpenLinker reports it as frozen and still updates the other offers of the product.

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
| Stock read-back | `OL_INPOST_VONHALSKY_STOCK_READBACK_SCHEDULER_ENABLED` |
| Offer status | `OL_INPOST_VONHALSKY_OFFER_STATUS_SYNC_SCHEDULER_ENABLED` |
| New returns, every 15 minutes | `OL_INPOST_VONHALSKY_RETURNS_POLL_SCHEDULER_ENABLED` |
| State of open returns, every hour | `OL_INPOST_VONHALSKY_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED` |
| Refunds made in the InPost panel, every 15 minutes | `OL_INPOST_VONHALSKY_REFUNDS_POLL_SCHEDULER_ENABLED` |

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

## Returns

InPost sends no event for a return, so OpenLinker reads lists.

- **New returns**: each poll reads every return with the status `NEW`. InPost gives this list no date filter.
  A return that is created and decided in the InPost panel between two polls is not imported.
- **One return**: the return itself shows its refund but not its reason. The list of the order's returns shows
  the reason. OpenLinker reads both.
- **Status**: OpenLinker keeps both words of InPost, for example `ACCEPTED/DECLINED`. An accepted return stays
  open until `ACCEPTED/REFUNDED`.
- **Lines**: equal units become one line.
- **Buyer data**: OpenLinker does not store the name, the email, the phone, the address or a bank account from
  a return. The order already has the contact data.
- **Reject**: InPost takes one of its own reasons. Only `RETURN_TIME_EXCEEDED` is known. For another reason
  OpenLinker looks for one matching code in InPost's list, and then for `OTHER`. The buyer does not see your
  comment, because InPost has no field for it.

## Refunds from OpenLinker

`refundsThroughInpost` is off by default. Then OpenLinker only records a refund, and you make it in the InPost
panel. No refund call leaves OpenLinker.

When it is on, a confirmed refund pays the buyer. **This is real money, and InPost cannot take it back.**

| The return | The call |
|---|---|
| Came from InPost | `POST /returns/{id}/accept`. It accepts the return and creates the refund. |
| Was recorded in OpenLinker | `POST /orders/{id}/refund` |

Only a person starts these calls. No poll, test or job does. InPost has no idempotency key, so OpenLinker sends
each call once. Before the call it reads the order's refunds, and it sends nothing when the new refund is higher
than what is left.

| InPost answers | OpenLinker shows | What to do |
|---|---|---|
| The payment is `REFUNDED` | Refunded | Nothing. |
| The payment is `NEW` | Sent, not confirmed | Wait. The hourly task reads the result. |
| The payment of a return is `DECLINED` | Declined, with the reason | See below. |
| The payment of an order refund is `DECLINED` | Refused, the buyer got no money | Remove the reason and refund again. InPost cannot repeat this payment. |
| A refusal (4xx) | Refused, nothing was sent | Correct what the message says. |
| No answer, a 5xx or an unclear answer | **Unknown** | See below. |

**The result of a refund is unknown.** OpenLinker does not send the refund again, because the buyer could get the
money twice.

1. Open the order in the InPost panel and look at its refunds.
2. If the refund is there, wait. For a return from InPost, OpenLinker reads the result within an hour.
3. If the refund is not there, make it in the InPost panel.

**The payment is declined.** The usual reason is a low balance (`MERCHANT_INSUFFICIENT_BALANCE`).

1. Add money to your InPost balance.
2. Open the return in OpenLinker and select *Try the payment again*.

This is a payment too. OpenLinker first asks InPost for the state, and it sends the retry only when the payment is
declined at that moment. Each decline is retried once, and there are at least 15 minutes between two retries. When
the answer to a retry gets lost, OpenLinker does not repeat it. Check the InPost panel.

A refund record that OpenLinker wrote when it sent the refund stays after a declined payment.

### Refunds made in the InPost panel

A refund does not change the order in InPost. The refunds poll reads the newest refunds and starts an order sync
for each order that OpenLinker has. It needs `OL_REFUND_OBSERVATION_ENABLED=true`, which is off by default. When
nothing changed, a poll costs one request.

OpenLinker records a refund under InPost's refund id. A refund that OpenLinker sent is therefore not recorded
again when it is read back.

## Claims

A buyer who reports a defect opens a claim. OpenLinker shows it on the *Returns* page as a complaint, with the date
until which InPost waits for your answer. The returns poll reads the claims that wait for a decision (`NEW`) too.
When only the claims cannot be read, the returns still come in.

InPost allows one decision about a claim, and you cannot change it later.

| The buyer asks for | You accept with | What InPost does |
|---|---|---|
| A refund | A refund: the full value of the claim. Or a price reduction: the amount that you enter. | **It pays the buyer at once.** |
| A partial refund | A price reduction: the amount that you enter | **It pays the buyer at once.** |
| A repair | A repair | It records your answer. No money moves. |
| A replacement | A replacement | It records your answer. No money moves. |

- **Another remedy**: InPost accepts only what the buyer asked for. OpenLinker refuses the rest and sends nothing.
- **Money**: an acceptance with money needs `refundsThroughInpost`. Without it OpenLinker sends nothing, and you
  accept the claim in the InPost panel. OpenLinker also checks that the order has enough money left.
- **Reject**: choose one of InPost's reasons. InPost gets your message as the description.
- **Message on acceptance**: InPost has no field for it. OpenLinker keeps it, and the buyer does not see it.
- **Must the item come back?** InPost has no such question, so OpenLinker does not ask it. Agree on it with the
  buyer.
- **The answer gets lost**: OpenLinker shows that the result is unknown and does not send the decision again.
  Check the claim in the InPost panel.
- **A decision in the InPost panel**: a later decision in OpenLinker is refused with a message that names the state
  of the claim.
- **Refund record**: InPost creates the refund, so OpenLinker records it when it reads the refunds. That needs
  `OL_REFUND_OBSERVATION_ENABLED=true`.
- **Declined payment**: the retry from [Refunds from OpenLinker](#refunds-from-openlinker) works for a claim too.

### Not checked on InPost Stage

The calls follow InPost's specification 1.7.12. Only the full refund of an order was made on Stage. The return
list, the accept, the reject, the payment retry, a partial refund and every call for a claim were not.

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
