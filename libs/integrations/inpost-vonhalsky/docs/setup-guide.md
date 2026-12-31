# InPost Von Halsky (InPost Buy) setup guide

How to connect an InPost Von Halsky store to OpenLinker, link its offers, keep their stock correct and
handle its orders.

Von Halsky is a sales channel only. Products and stock come from your shop or your ERP.

OpenLinker has two InPost connections. They do different work, and most sellers need both:

| Name in OpenLinker | What it does |
|---|---|
| *InPost Buy - sales in the InPost app* | This guide. It keeps the stock of your InPost offers up to date and imports their orders. |
| *InPost - shipping labels* | Buys InPost labels through ShipX. |

## Before you start

InPost recommends one integration for each brand. If another system already updates the stock of your
InPost offers, turn off its stock updates before you create the connection. Two systems that write the
stock of one offer overwrite each other.

## 1. Create the connection

**In the InPost Merchant Portal:**

1. Open *Integrations -> API*.
2. Copy the *Organization ID* from this page. It is not the first ID in the address of the portal.
3. Select *Create app*.
4. Select the login method *Client credentials*. The portal recommends the other method, but OpenLinker does
   not use it.
5. Select all five scopes: `api:categories:read`, `api:offers:read`, `api:offers:write`, `api:orders:read`
   and `api:orders:write`.
6. Copy the client ID and the client secret. InPost shows the secret once. If you lose it, create a new
   application.

**In OpenLinker:**

1. Open *Connections*, add a connection and select *InPost Buy - sales in the InPost app*.
2. Enter a name, the client ID, the client secret and the *Organization ID*.
3. Select the environment that the keys belong to. Keys from one environment do not work in the other.
4. Select *Connect and test*.

If the test fails, OpenLinker says what to correct:

| The message is about | What to do |
|---|---|
| The client ID or the client secret | Check both keys and the environment. If you lost the secret, create a new application. |
| The organization | Copy the *Organization ID* again. The keys are correct. |
| The permissions | Select all five scopes. If you cannot change them, create a new application and replace the keys in the connection settings. |

The test cannot check the scopes `api:offers:write` and `api:orders:write`. InPost shows a missing one only
when OpenLinker writes.

### Roles of the connection

The connection page shows two roles under *Overview -> Connection roles*: *Marketplace offers* (`OfferManager`) for the
offer link and the stock, and *Order source* (`OrderSource`) for orders. A new connection has both on.

A connection keeps the roles that existed when you created it. If you created it before OpenLinker could read
InPost Buy orders, turn orders on yourself:

1. Open the connection and go to *Overview -> Connection roles*.
2. Turn on *Order source*.
3. Choose which orders to import first, then select *Enable order reading*.

The keys do not change if the application already has all five scopes.

## 2. Select the product catalog

OpenLinker matches offers by EAN inside one product catalog.

- With one catalog connection, OpenLinker selects it by itself.
- With two or more catalog connections, select the catalog in the connection settings. Without it,
  OpenLinker does not match by EAN.

## 3. Link the offers before you turn on orders

OpenLinker must know which product an offer sells before the first order for it arrives.

1. Make sure that each product in your catalog has its EAN.
2. Wait for the offer scan. It runs every 30 minutes.
3. Open the listings page and make sure that your InPost offers are there. An offer whose status OpenLinker
   has not read yet is on the *Unsynced* tab.

A new connection reads orders at once. To wait for the offers, turn off *Order source* right after you create
the connection, and turn it on again when the offers are there. Then open the *Orders* tab. If orders from the
time between are missing, use *Get a chosen period* to import them.

An order for an offer that is not linked waits as *Awaiting mapping*. Open the order and use *Match product*. This
links the offer and also starts the other orders that wait for it.

An offer stays unlinked when:

- its EAN is empty or is not in the catalog;
- two variants in the catalog have the same EAN;
- it is `CLOSED` or `REJECTED` in InPost.

## 4. Keep a stock reserve

On the connection page, open *Stock and price on this destination* and set *Units to hold back*.

InPost warns that a lower stock may not stop a purchase that is already in progress. A reserve protects
you from selling an item twice. To stop the sale of an offer at once, close the offer in the InPost
Merchant Portal.

## 5. Choose where orders start

The form asks which orders OpenLinker imports: only new ones, the ones from a date, or all of them. OpenLinker
reads orders by their last change. An older order that changed after your date also comes in.

## 6. Send orders with InPost labels

InPost links a parcel to its order by itself. OpenLinker cannot send a tracking number to InPost Buy. The
link works only when both are true:

- the label is an InPost label, bought through the *InPost - shipping labels* connection;
- the label carries the email of that order. InPost makes a new address for each order, a long random text.
  Do not change it on the label form.

A parcel with another carrier does not show on the InPost order.

### Warnings before you choose a carrier

OpenLinker warns you before you save a carrier rule or buy a label, in two places: the carrier rule of a delivery
method, and *One more label* or a replacement on an order.

| Carrier | What OpenLinker does |
|---|---|
| *InPost - shipping labels* | No warning. |
| Another carrier, for *Kurier InPost* | Warning: InPost will not show this parcel to the buyer. You can still save the rule or buy the label. |
| Another carrier, for *Paczkomat InPost* | Only InPost delivers to its parcel lockers, so OpenLinker refuses a new rule. A rule saved earlier stays, and you can still save your other rules. |
| A broker (for example Furgonetka) | Warning: InPost may not show this parcel. A broker can buy an InPost label, but it is not known yet whether InPost links it. OpenLinker never refuses a broker. |

A seller may have a reason to send a courier parcel with another carrier, so the courier warning does not stop you.
Change the carrier rule if the warning is not what you want.

### Why a parcel is missing in the InPost app

After you buy a label, OpenLinker reads the order every 15 minutes and shows the result under *Shipping notice* on the
order page and at the packing station:

| Text | Meaning |
|---|---|
| Does not show the parcel yet, checking again | InPost has not linked the parcel yet. |
| Shows the parcel | The parcel is on the InPost order. |
| Does not show the parcel | InPost did not link the parcel in about an hour. The buyer does not see the shipment. |

When InPost does not show the parcel, check the carrier and the email of the label. If the parcel has not left yet,
cancel the label and buy a new one through *InPost - shipping labels*, with the email of the order. You cannot add
the tracking number by hand in the InPost Merchant Portal.

On the InPost test environment, a correct label did not link when the shipping account belonged to another company
than the store. InPost has not confirmed that this is the cause. If your labels are correct and no parcel links, ask
InPost whether both accounts belong to the same company.

OpenLinker stops checking an order after 48 tries. This takes 12 hours or more. A new label starts the check again.

The connection page has no choice of when InPost gets the tracking number, because OpenLinker does not send it.

Mail to this address reaches the buyer. With `OL_STORE_PII=false`, OpenLinker does not store the email, so it
cannot create a label automatically. Create the label by hand, with the email that InPost has for this order.

## 7. Close an order that you cannot send

InPost does not allow anyone to cancel a paid order. Refund it instead.

1. Open the order in the InPost Merchant Portal and refund the full amount, delivery included.
2. Wait until InPost has paid the refund. On Stage this took about 10 seconds.
3. Open the order in OpenLinker and cancel it.

OpenLinker then releases the reserved stock and cancels the packing work. If you cancel before the refund,
OpenLinker refuses, and a label that you already bought stays valid. If the refund is still in progress, wait.
Do not refund the order again.

OpenLinker asks InPost through this connection. If it says that the connection is not ready, open the connection
and make sure that it is on, that *Order source* is on and that the connection test passes. Then cancel again.

An InPost refund does not cancel the order in OpenLinker by itself.

## How stock works

- OpenLinker writes the full quantity, not a difference. InPost lowers the stock by itself at a sale, so
  the same sale is not subtracted twice.
- The unit of the offer (`UNIT`, `PAIR`, `SET`, `OTHER`) does not change.
- Quantity 0 stops the sale (`SOLDOUT`). A positive quantity starts it again.
- A write to an offer that does not exist, is closed or is rejected fails, and the job shows the error.
- InPost does not put the units back after a refund. When you cancel the refunded order in OpenLinker,
  OpenLinker writes the current quantity to the offer.

## How prices work

- OpenLinker writes the gross price in PLN. Other currencies are refused.
- The tax rate, the stock and the unit do not change.
- OpenLinker does not change titles, descriptions or tax rates of InPost offers yet. Change them in the
  InPost Merchant Portal.

## Offer status

OpenLinker reads the status, the price and the quantity of your offers every hour. The listings page shows why
InPost holds or rejects an offer. A sold-out offer is inactive, but it is not an error.
