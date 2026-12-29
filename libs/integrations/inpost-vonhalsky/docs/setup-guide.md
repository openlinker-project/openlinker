# InPost Von Halsky (InPost Buy) setup guide

How to connect an InPost Von Halsky store to OpenLinker, link its offers and keep their stock correct.

Von Halsky is a sales channel only. Products and stock come from your shop or your ERP.

## 1. Create the connection

Follow [Setup](../README.md#setup) in the README, then run *Test connection*.

The connection needs the `OfferManager` capability. A new connection has it on. A connection that you
created before this capability existed does not get it by itself. Turn it on in the connection's
capabilities.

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
4. Turn on orders only after that.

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
