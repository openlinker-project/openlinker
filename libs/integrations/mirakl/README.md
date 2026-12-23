# @openlinker/integrations-mirakl

Mirakl Seller API plugin for OpenLinker. Every Mirakl marketplace runs the same
Seller API, so this package holds the shared client and adapters, and each
marketplace is an **operator profile** (`src/operators/`) that becomes its own
connection type in OpenLinker. See ADR-093.

| Operator | Profile | Adapter key | Platform type |
|---|---|---|---|
| Empik Marketplace | `empik.profile.ts` | `empik.mirakl.v1` | `empik` |

## What ships today (#4274)

- Connection: config and credentials validation, a connection test (A01
  `GET /api/account`), retry and auth-failure classifiers.
- `MiraklHttpClient`: `Authorization: <key>` (no `Bearer`), optional `shop_id`,
  both Mirakl error shapes, 429 with `Retry-After`, multipart CSV uploads, an
  8 MiB response cap.
- Offset and seek pagination helpers.
- `MiraklImportTracker`: status and error reports for offer, stock, price and
  product imports.

## Orders (#4275)

The plugin advertises `OrderSource`. The `{platform}-orders-poll` scheduler task
runs every 5 minutes (`OL_EMPIK_ORDERS_POLL_SCHEDULER_ENABLED=false` turns it
off) and:

1. Accepts every order waiting for acceptance (OR21, every line accepted),
   only when the connection sets `orderAcceptance: 'auto'` (the setup wizard
   asks; the default is `off`). Acceptance does not check stock.
   `ORDER_INVALID_STATE` counts as already handled; other refusals are logged
   and not retried. A rate limit or network fault ends the acceptance pass but
   not the poll: the feed is still read, and waiting orders are tried again on
   the next poll. Only an authentication failure fails the poll.
2. Reads orders changed in a closed `last_updated_date` window (OR11), with a
   2-minute overlap and a 7-day lookback on the first run. Orders still in
   `STAGING` or `WAITING_ACCEPTANCE` are not read. A window that does not fit is
   halved, and the cursor advances only past what was read whole.

The mapper reads the buyer tax number from the order field `nip`, the email
from `customer-email`, the pickup point from `shipping_pudo_id` and
`delivery-point-name`, cash on delivery from a `_POD` shipping type, and the
line VAT from `taxes[]`. Order lines resolve through `Offer` mappings keyed by
the shop SKU (`offer_sku`).

The order shape follows the Mirakl spec; it is confirmed on the first real
Empik order. Offers arrive with #4277 (epic #4273).

## Order fulfilment writeback (#4276)

The order source also tells the operator what happened to an order, each part
in its own class behind `MiraklOrderSourceAdapter`:

- **Shipped** (`OrderStatusWriteback`, `dispatched`): OR23 with the tracking
  number, then OR24. Mirakl keeps one tracking number per order, so a second
  parcel's number is logged and not sent. The carrier code comes from the
  connection's `carrierCodes` (`platformType` -> SH21 code), else a built-in
  table (an InPost order to a parcel locker goes as `paczkomatyinpost`, any
  other as `inpostpaczkakurierska`); a carrier with no code is sent by name.
- **Cancelled**: OR29, the whole order. A shipped order is refused; it can only
  be refunded on the marketplace.
- **Delivered, in progress, paid**: `unsupported`. The operator moves an order
  to received itself and collects the payment.
- **Readback** (`OrderFulfillmentReadback`): the order's state and its tracking
  number from OR11, including a shipment the seller entered in the panel. The
  `{platform}-source-fulfillment-status-sync` task reads it every 15 minutes
  (`OL_EMPIK_SOURCE_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED=false` turns it
  off); without it a panel shipment would never reach OpenLinker.
- **Mapping options** (`SourceOptionsReader`): delivery methods are SH12
  shipping types, keyed by the same code the order carries (Empik: `STORE`,
  `DIGITAL` among them). Order statuses are the OpenLinker statuses an order
  arrives in, labelled with the Mirakl states folded into each, because a
  status mapping is looked up by the order's OpenLinker status. Payment methods
  are `online` and `cash_on_delivery`, the values the order carries as
  `sourcePaymentMethod`.
- **Invoice** (`OrderBillingDocumentUploader`): OR74 as the profile's invoice
  type (Empik: `CUSTOMER_INVOICE`, read from DO01). OR72 is checked first, so a
  retry after a lost answer reads `already-present` instead of a second copy.

Every write reads the order first, so a replayed event does not write again.
A carrier code Mirakl refuses is resent once by name, so a wrong code (or a
wrong `carrierCodes` entry) cannot keep an order unshipped; the warning in the
log names the code to fix.

**Not yet verified on staging.** Only reads were checked (SH12, OR72, DO01,
OR11 for an unknown order); there was no real staging order to write to. So
these wait for one:

- OR23 + OR24 (ship with tracking) and OR29 (cancel) on a real order.
- OR23 on an order already `SHIPPED`, the path a tracking number that arrives
  after dispatch takes.
- OR74 invoice upload, and whether Mirakl keeps the file name as sent: the
  duplicate check before a retry compares file names.
- Cancelling an order still `WAITING_ACCEPTANCE`: OR29 may be refused there
  (refusing it is OR21), which is reported as `rejected`.

## Offers: stock, price, linking, status (#4277)

`MiraklOfferManagerAdapter` keys every offer by its `shop_sku`, the same key
STO01, PRI01 and order lines use.

- **Stock and price are recorded, then sent in batches.** A stock change
  (`updateOfferQuantity`, `OfferQuantityBatchUpdater`) or a price change
  (`OfferFieldUpdater`, price only) goes into `mirakl_offer_writes`. Every
  5 minutes `marketplace.offerQuantity.reconcile` sends all pending stock as
  ONE STO01 file and all pending prices as ONE PRI01 file, then follows each
  import (`PendingQuantityAckReconciler`). Mirakl asks sellers not to import
  more often than every few minutes, so stock is not sent per change.
- **`COMPLETE` is not success.** When an import reports failed lines, the
  error report is read and those offers fail with Mirakl's reason; a line
  that names no SKU fails the whole import.
- **Never OF24.** OF24 resets every field it does not receive (on staging a
  partial write zeroed the quantity). A spec fails the build if any production
  file POSTs to `/api/offers`.
- **Linking** (`OfferLister`): OF21 pages with shop SKU and EAN, for
  `marketplace.offers.sync` (hourly).
- **Status** (`OfferStatusReader`): `active` and `inactivity_reasons` from OF21
  filtered by SKU, with the price and quantity the channel shows (hourly).
  `NO_MIN_SHIPPING_RATE` and `SHOP_NOT_OPEN` are reported once per connection,
  `ZERO_QUANTITY` per offer, and an unknown reason verbatim.

A value written twice is harmless (stock and price are absolute), so a file
whose answer was lost, or that Mirakl answered without an import id, is simply
sent again on the next pass. The stock file and the price file are sent
independently, so one that cannot go out does not hold back the other.

**Known gap: recorded, not applied.** The adapter reports success once a change
is recorded, so core moves its freshness mark (#2617) before Mirakl has
applied anything (the Allegro shape, ADR-067 amendment #2621). A line Mirakl
later fails is marked `failed` with its reason and is not re-sent
automatically: the offer keeps the old value until the next stock or price
change, or until the inventory sweep sends the stock again.

## Listing from OpenLinker (#4278)

On a Mirakl operator an offer points to a catalogue card, found by EAN.

- **Taxonomy**: H11 categories (`CategoryBrowser`), PM11 card attributes with
  VL11 values (`CategoryParametersReader`), and the tree's identity
  (`empik` / `empik:staging`), so the destination taxonomy projection,
  category mappings and attribute rules work.
- **Card match** (`EanCategoryMatcher` in the wizard, `CategoryBarcodeMatcher`
  when the offer is built): P31 by EAN, up to 100 per request.
- **Card exists** (`OfferCreator`): OF24 once per offer with the full field
  set (EAN, state 11, price, quantity, lead time, logistic class, `gpsr-*`
  fields from `Product.gpsr`). The import is recorded, so the offer reads
  `activating` while it runs and `inactive` with Mirakl's reason if refused.
  Lead time and logistic class come from the wizard, else
  `config.offerDefaults`.
- **No card (part 2)**: OpenLinker creates one.
  - The card is built from the offer: category, catalogue code (the shop
    SKU), title, description, EAN, images (main + up to 10 more), VAT
    (matched to the operator's list by label), the variant group
    (`VARIANT_GROUP_MKPL`), and a set (`650` = Tak) or a multipack
    (`2039` = N) from the bundle definition, where the category has the
    attribute. A multipack in a category without `2039` is marked a set
    (`650` = Tak) instead (Empik's "Wkrętarki" has no `2039`). These attributes are hidden in the wizard, except `2039`: it is hidden
    for a multipack only. For a set of different products and for a product
    that is not a bundle the operator fills it, and the wizard warns when a new
    card leaves it empty (`empik:card-pack-quantity-empty`), because Empik
    refused such a card although PM11 reports `2039` as OPTIONAL (#4631). The
    rest come from the offer's parameters. A set's contents (`ADRU`) is a list of item types
    (for example "kubek"), not product names, so the operator picks it in the
    wizard where the category has it.
  - A required attribute left empty, a value not on the operator's list, or
    an image Empik cannot download (loopback, private network, a bare host
    name, not http(s)) refuses the create naming the problem. The wizard shows
    the same before submit: `empik:card-no-image`,
    `empik:card-image-not-public`, `empik:card-no-description`,
    `empik:card-missing-parameters`, plus the advisory `empik:new-card`. An
    EAN typed in the row editor after Resolving is looked up again (P31), so
    these checks apply to it too.
  - An attribute is required when PM11 says so (`required` or
    `requirement_level: REQUIRED`). Empik validates some attributes outside
    PM11: PM11 on staging reports `Optyka` in "Aparaty kompaktowe" and
    `Pamięć wewnętrzna` in "Smartfony" OPTIONAL, yet the card import refuses a
    card without them (MCM-04000). The wizard cannot block such a card. The
    refused card reads `Empik needs "<attribute>" to create the product card.`,
    one error per missing attribute, so the operator fills it and lists the
    product again.
  - The create answers `validating`. While the card is queued or reviewed the
    status read answers `activating` with `awaitingMarketplaceReview`, so the
    creation poller keeps waiting (every 15 minutes, up to 48 hours) instead
    of timing out after its normal ~9 minutes, and the record ends `active`
    or `failed` with Empik's reason. On staging the cards reached the catalogue
    about 30 minutes after they were sent.
  - The card waits in `mirakl_offer_writes` (kind `card`). The offer-writes
    job (every 5 minutes) sends queued cards as one P41 file at most every 15
    minutes, follows the import (P42), fails a refused card with Mirakl's
    reason (reports P47 / P44, matched by catalogue code), and sends the
    queued OF24 once P31 finds the card, with the stock and price recorded
    since the card was queued (the stock and price files sent meanwhile
    failed, because Empik did not know the offer yet). A card not accepted
    within the poller's 48-hour review budget from when it was queued fails,
    so no offer goes out after the poller gave up. A card that fails for good
    drops the offer mapping the create wrote, so the variant can be listed
    again.
  - The catalogue code is the shop SKU cut to the operator's limit
    (`cardAttributes.catalogCodeMaxLength`; Empik refuses more than 26
    characters).
  - A single-value LIST with more than 1 000 values (Empik's producer,
    brand) is not sent to the wizard. The parameter is marked `valueSearch`,
    and the wizard searches the list (`CategoryParameterValueSearcher`,
    #4616): the operator types two characters and picks a value. A long list
    is read once and kept in a bounded process cache (40 lists, 6 hours). A
    typed name the list does not hold blocks the row on the Review step
    (`empik:card-value-not-in-list`). The create still reads the list whole
    and sends the code of the value whose name matches what was typed
    (case-insensitive); a name the list lacks refuses the card before
    anything is sent, naming similar values. A long multi-value LIST stays
    free text.

Verified end to end on staging (2026-11-26): three cards sent as import
30573 reached the catalogue about 30 minutes later (P42 still read `SENT`,
which is why arrival is read from P31), and the card pass sent their offers,
which went live. The offer's "draft" switch does nothing on Empik, which has
no draft offers.

## Returns (#4279)

The order source is also a `ReturnSourceReader` over RT11 (`GET /api/returns`):

- **Feed** (`marketplace.returns.poll`, every 15 minutes; Mirakl recommends
  RT11 at most every 5): closed `return_last_updated_from` / `_to` windows,
  the orders feed's window rules. A changed return comes back with a new
  `last_updated`, so the feed also carries transitions.
- **One return**: RT11 by `return_id`, plus the order (OR11), because RT11
  lines carry only the order line id, quantity and reason; the order adds the
  line's `offer_sku`, title and unit price that core matches lines on. A return
  the feed just read is answered from the host cache (20 minutes), so the
  per-return sync jobs after a feed cost no extra RT11 call. `return_id` comes
  from Mirakl's documentation and is not yet checked on Empik.
- **Status** (`marketplace.returns.statusSync`, hourly): re-reads up to 10 open
  returns per pass, one RT11 call each.
  Terminal states declared: `CLOSED`, `REFUSED`, `CANCELED`; `RECEIVED` and
  `NO_RECEPTION` keep being re-read.
- The reason stays Mirakl's code (`RETURN_BROKEN_ITEM`, ...).

Follows Mirakl's RT11 documentation; Empik staging has no return yet, so the
fixture is to be checked against the first real one.

## Refunds

- **Read** (`RefundSourceReader`, always on): the refunds already paid on an
  order, from OR11 `order_lines[].refunds` in state `REFUNDED`, one per line
  refund, with the payment instant (`transaction_date`) or none.
- **Send** (`RefundExecutor`, OR28 `PUT /api/orders/refund`): only on a
  connection with `refundsThroughMarketplace: true`; otherwise a confirmed
  refund is recorded as made outside OpenLinker. Core asks for one amount; it is
  spread over what is left to refund on the order's lines, product parts first,
  then shipping, with line taxes in proportion. More than is left is refused
  before sending. The reason maps to the operator's refund codes (Empik: RE02
  `REFUND`, in the operator profile).
- Mirakl takes no idempotency key, so the key (hashed) is kept in Postgres,
  `mirakl_refund_attempts`, claimed by one conditional insert just before
  OR28: a retry answers from the first refund, and a retry of an attempt that
  did not finish throws (outcome unknown) instead of refunding again. A
  flushed cache cannot make a refund go out twice. A sent refund is
  `accepted`: the operator pays it out later.
- A refund OpenLinker sent is not reported by the reader once paid out, or
  core would record it a second time as made outside OpenLinker and relay it
  to the order's other channels again. The sender marks the line refunds it
  created (ids in the OR28 answer, plus ids new on the order when it is read
  back) in `mirakl_sent_line_refunds`, and the reader skips them.

Not checked live: staging has no orders to refund.

## Catalogue and stock master (#4284)

A connection can treat the seller's Mirakl offers as the catalogue and the
stock source of truth: enable `ProductMaster` and `InventoryMaster` on it and
turn `OfferManager` off (a stock master is never also a stock write-back
target, #1498). Both are off on a new connection, which stays a marketplace.

- **Products**: each offer (OF21) is a product with one variant, keyed by
  `shop_sku`: title, description, brand, EAN, gross price and category.
  Images are the catalogue card's pictures, read from P11
  (`/api/products/offers`, up to 100 cards a call) because OF21 has none; a
  card without a picture (most Empik book cards) gives none. No VAT rate (not
  on the offer). A description that is only CSS, which some Empik cards
  return instead of text, is left out. Writing the catalogue from OpenLinker
  is refused. An
  offer that disappears from OF21 is a product deleted at the master, so its
  listings elsewhere pause.
- **Stock**: the offer quantity, pooled. A change from OpenLinker (a routed
  sale, a manual correction) reads the current quantity and queues
  `current + delta` in `mirakl_offer_writes`, under a per-offer lock, with a
  seven-day idempotency key. Mirakl takes one STO01 file per shop about every
  30 seconds (a second one inside the window answers 429, measured on Empik
  staging), so changes are never sent one by one: the `empik-master-stock-writes`
  task (every minute, `marketplace.offerQuantity.reconcile`) resolves each
  queued line under that SAME per-offer lock, FREEZING it to the resolved
  absolute quantity before it leaves - so a resend after a lost acknowledgement
  sends the same number again, and a concurrent change for that offer waits for
  the file rather than merging into a row already on its way - then sends
  everything queued as one file and settles it from the import report, the
  #4277 path. Until a write is settled (sent or not), the queued number stands
  in for OF21. Known window: a sale made on the marketplace between that read
  and Mirakl applying the file is written over.
- **Orders**: on such a connection order lines name the product
  (`shop_sku`) instead of the offer.
- The core master sweeps (every 20 / 15 minutes) drive both; OF21 has no
  multi-sku filter, so a sweep costs one OF21 call per product.

## Connecting

Step-by-step guide with screenshots: [docs/empik-setup-guide.md](./docs/empik-setup-guide.md).

1. In the operator's seller panel, open the user menu and generate an API key
   (Empik: "Klucz API"). One key per shop.
2. Create the connection in OpenLinker with the key and the environment
   (`production` or `staging`). Set `shopId` only when one key reaches several
   shops.
3. Set up at least one shipping zone in the seller panel (Settings, Shipping
   configuration, Shipping charges). Without one every offer stays inactive
   with `NO_MIN_SHIPPING_RATE`, and Mirakl offers no API to set it.

Empik's test platform is `https://stg1.marketplace.empik.com`; a staging key
answers 401 on production.

## Call frequency

Mirakl documents a recommended and a maximum frequency per call (Seller API
reference, "Call Frequency"); a call above the maximum answers 429 with
`Retry-After`. What the plugin does against it:

| Call | Mirakl maximum | Plugin |
|---|---|---|
| STO01 stock import | once per minute (recommended every 5) | offer writes every 5 min; master stock writes every minute, one file |
| PRI01 price import | once per minute | with the offer writes, every 5 min |
| OR11 orders | once per minute | every 5 min |
| RT11 returns | every 5 minutes | feed every 15 min (follow-up reads from the cache); status sync up to 10 calls an hour |
| A01 account | once per day | connection test only |
| OF21 / P31 | per page view | master sweeps: one OF21 per product |

Empik staging refused a second STO01 file inside about 30 seconds. The hourly
total per shop is not published in the reference, so no connection rate limit
is set. A 429 that outlives the client's own retries is deferred by the
retry classifier (Mirakl's `Retry-After`, else one minute) without spending a
job attempt.

## Mirakl rules the adapters rely on

- Webhooks are operator-only, so everything polls.
- Every write is an async import. `COMPLETE` means the file was read, not that
  every line applied: read the error lines.
- OF24 replaces the whole offer, so stock and prices go through STO01 and PRI01.
