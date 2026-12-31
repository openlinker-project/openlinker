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

Mail to this address reaches the buyer. With `OL_STORE_PII=false`, OpenLinker does not store the email, so it
cannot create a label automatically. Create the label by hand, with the email that InPost has for this order.

## 7. Write to a buyer

InPost Buy has no messages in its API, but it forwards email. You can write to the buyer from the order in
OpenLinker.

1. Open the connection in OpenLinker and set the default mailbox for buyer emails.
2. Open the order and find the *Contact with the buyer* card.
3. Write the email and send it.

The buyer's answer comes to your mailbox, not to OpenLinker. The buyer sees an InPost address that contains the
address of your mailbox, so use a company mailbox and not a private one.

If the card says that the order has no email address, OpenLinker does not store personal data
(`OL_STORE_PII=false`), or the data of this buyer was removed.

### Invoices go to the buyer by email

InPost Buy cannot take an invoice on its order. OpenLinker therefore emails each issued invoice to the order's
email address: the PDF attached, or a link when the invoicing provider gives no file. You need only the default
mailbox from step 1 above.

- The sales document card on the order says *Sent to the buyer by email*. *Activity* shows each email.
- OpenLinker emails each invoice at most once. If the email failed, OpenLinker does not send it again by itself,
  because it may have arrived. Check *Activity*, then use *Send by email* on the card if necessary.
- If OpenLinker could not email the invoice (for example, no mailbox is set), the card says *Not emailed to the
  buyer*. Fix the cause, then select *Try again*.
- To stop this, open the connection and set *Email the document to the buyer* to *Off* in the *Documents by email*
  section.
- You do not need a buyer-email automation on a document being issued. If you have one, the buyer gets both
  emails.
- Receipts are not sent this way.
- Not checked on InPost Stage yet: that InPost forwards an email with a PDF attachment.

## 8. Close an order that you cannot send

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
