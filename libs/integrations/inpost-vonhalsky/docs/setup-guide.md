# InPost Von Halsky (InPost Buy) setup guide

How to connect an InPost Von Halsky store to OpenLinker, link its offers, keep their stock correct and
handle its orders.

Von Halsky is a sales channel only. Products and stock come from your shop or your ERP.

## 1. Create the connection

Follow [Setup](../README.md#setup) in the README, then run *Test connection*.

The connection needs the `OfferManager` capability for offers and stock, and `OrderSource` for orders. A new
connection has both on. A connection that you created before a capability existed does not get it by
itself. Turn it on in the connection's capabilities.

## 2. Select the product catalog

OpenLinker matches offers by EAN inside one product catalog.

- With one catalog connection, OpenLinker selects it by itself.
- With two or more catalog connections, set `masterCatalogConnectionId` in the connection config. Without
  it, OpenLinker does not match by EAN.

## 3. Link the offers before you turn on orders

OpenLinker must know which product an offer sells before the first order for it arrives.

1. Make sure that each product in your catalog has its EAN.
2. Wait for the offer scan. It runs every 30 minutes.
3. Open the listings page and make sure that your InPost offers are there.
4. Keep `OrderSource` off until then.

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

When you create the connection, choose which orders OpenLinker imports: only new ones, the ones from a date,
or all of them. OpenLinker reads orders by their last change. An older order that changed after your date also
comes in.

## 6. Send the parcel with the buyer's InPost email

InPost gives each order its own coded email address, a long random text. InPost finds the parcel of an order
by this address.

- Do not change the email on the label.
- Create the label in InPost ShipX.
- Mail to this address reaches the buyer.
- With `OL_STORE_PII=false`, OpenLinker does not store the email, so it cannot create a label automatically.
  Create the label by hand, with the email that InPost has for this order.

## 7. Close an order that you cannot send

InPost does not allow anyone to cancel a paid order. Refund it instead.

1. Open the order in the InPost Merchant Portal and refund the full amount, delivery included.
2. Wait until InPost has paid the refund. On Stage this took about 10 seconds.
3. Open the order in OpenLinker and cancel it.

OpenLinker then releases the reserved stock and cancels the packing work. If you cancel before the refund,
OpenLinker refuses, and a label that you already bought stays valid. If the refund is still in progress, wait.
Do not refund the order again.

An InPost refund does not cancel the order in OpenLinker by itself.

## How stock works

- OpenLinker writes the full quantity, not a difference. InPost lowers the stock by itself at a sale, so
  the same sale is not subtracted twice.
- The unit of the offer (`UNIT`, `PAIR`, `SET`, `OTHER`) does not change.
- Quantity 0 stops the sale (`SOLDOUT`). A positive quantity starts it again.
- A write to an offer that does not exist fails, and the job shows the error.
