# How OpenLinker decides which document a sale gets

Every sale needs a document: either an **invoice** or a **fiscal receipt**. OpenLinker does not decide which one your business owes. You set that up per market, and OpenLinker follows what you set.

This page explains how it follows it, so you can work out why any given order got the document it got, or why it got none.

> Setting a market up for the first time: see [Setting up a market](./sales-documents-setting-up-a-market.md).
> What a state on an order means: see [Sales document states](./sales-documents-state-reference.md).
> A screen-by-screen walkthrough of the settings and the per-order panel: see [Sales documents (routing)](./user-guide/04b-sales-documents.md).

## The short version

For each order, OpenLinker looks at the country the order is delivered to, and then works through four steps in order. The first one that produces an answer wins.

1. **Your enabled rules for that country.** Exactly one must match.
2. **That country's last row**, *Other orders from <country>*, if no rule matched. It is set to a document and its issuer, to **Hold**, or to **Like the other countries**.
3. **Rest of world**, if no rule matched and the last row is *Like the other countries*, or the country has no last row at all. A new country starts this way.
4. **Nothing.** The order is held, and the reason is shown on the order.

An order with no delivery country at all (a pickup, a digital sale, a sale at the till) skips steps 1 and 2 and is decided by Rest of world.

An order that is held is not lost. Nothing is issued, nothing is sent anywhere, and it will be issued as soon as the setup can answer.

## Step 1: your rules

A rule says: *when these things are true, issue this document through this issuer.*

A rule can ask about:

- **the sales channel**: the connection the order came from, as *is one of* or *is not one of*. Channels are connections, not platforms: two Allegro accounts are two channels;
- **the payment method**: online, bank transfer or cash on delivery;
- **whether the buyer wants an invoice**: only Allegro reports this; on every other channel it is unknown;
- **whether the buyer gave a tax ID**;
- **the order total**, compared with an amount in one currency;
- **the order currency**.

All of a rule's conditions must be true for it to match. If several conditions are listed, they all apply, not any of them. A condition you do not add matches every order.

A rule works only once it is **enabled**. A **draft** is saved but does nothing yet, and does not count when checking for overlaps. A rule also has a start date: it covers orders **placed** from that date, including earlier-saved orders still waiting for a document. Documents already issued never change.

When you save a change to your rules or to a last row, OpenLinker re-decides the orders placed in the last 30 days that are still waiting for a document, using the new rules. If more than 50 orders would be re-decided, you are asked to confirm first.

Two things about rules surprise people, so they are worth stating plainly.

**Exactly one rule must match.** Rules have no order and no priority. If two enabled rules both match an order, OpenLinker does not pick the first, the newest, or the most specific one. It holds the order and tells you the rules overlap. This is deliberate: for a tax document, picking one at random would be worse than waiting for you. The rule composer checks for overlaps before you save, and a rule that overlaps an enabled one can only be saved as a draft.

So if you see *Rules overlap*, narrow the conditions until only one can apply to that kind of order.

**A rule that asks about something OpenLinker does not know can never match.** Every condition reads *yes*, *no* or *unknown*, and only *yes* counts. If a condition reads a fact that is not recorded on the order, the answer is unknown, so the rule does not fire for that order and the last row decides. This holds for *is not one of* too: an order whose channel is unknown matches neither.

This is not a hypothetical. The starter rules for Poland ask whether the buyer gave a tax ID, and OpenLinker records that fact only when the order's source reports it. All four sources can, but each only under its own condition: PrestaShop when the buyer filled in a VAT number on the address; Allegro and Erli when the buyer requested a VAT invoice; WooCommerce only if the store runs a supported VAT-number plugin. An order whose source asserted nothing leaves the condition neither true nor false, so the rule does not fire for that order. The rule composer warns when a rule reads the tax ID and shows how many waiting orders do not report it. Set the country's last row to a document either way, so those orders still get one.

**An amount in another currency does not match.** Amounts are never converted. A rule with a limit in euros reads *no* for an order in złoty, so the order moves on to the next rule or the last row.

## Step 2: the country's last row

If no rule matched, the last row under the country's rules decides. It is called *Other orders from <country>* and has three settings:

- **Document**: every order no rule matched gets this document from this issuer.
- **Hold**: those orders wait without a document, on purpose, until you deal with them. Before you save, you see how many waiting orders this stops.
- **Like the other countries**: the order goes on to Rest of world.

A country has exactly one last row. Adding or removing a rule never changes it. A country with no last row behaves as *Like the other countries*.

When you upgrade, every country that already had rules and no default gets a last row set to **Hold**, because that is what such a country did before. Change it if you want those orders to go on to Rest of world.

## Step 3: Rest of world

**Rest of world** is a fallback for every country whose last row says *Like the other countries*, for every country with nothing set, and for orders with no delivery country.

It has its own rules and its own last row, read the same way as a country's. Its last row has no *Like the other countries*: there is nothing after it, so an order it does not decide is held.

A country whose last row is set to a document or to **Hold** never reaches Rest of world. That distinction matters when you are debugging: setting up Rest of world does not change an order from such a country.

Earlier versions had a "primary" connection that issued whatever no rule covered. That setting is retired. When you upgrade, the connection it would have picked becomes the Rest of world default, unless Rest of world already had a default or any rule of its own, so the same orders keep getting the same document.

## Step 4: nothing

If nothing above produced an answer, the order is held and the reason is recorded on it. You will see the reason on the order row and on the order itself, and **Check orders** lists every held order with its reason.

## Working out what happened to one order

Open the order. The sales document panel states which document routing chose and which issuer will issue it, or, if nothing was chosen, why not. **Why this document?** on that panel walks through the decision: each rule of the order's channel, how each condition read, and whether the country's last row or Rest of world decided.

If nothing was chosen, the reason is one of these:

| Reason | What it means | What to do |
|---|---|---|
| Rules overlap | More than one enabled rule fits this order | Narrow the conditions so only one can match |
| Held by country setting | No rule matched, and the last row is set to **Hold** | Add a rule that covers it, or set the last row to a document |
| No rule matched | Rules exist, nothing matched, and nothing below decided | Add a rule that covers it, or set a last row |
| No routing anywhere | Neither the country nor Rest of world has anything set | Set up that country, or give Rest of world a last row |
| Two setups apply | The country still holds both an invoice default and a receipt default from an older version | Keep one, or add a rule that decides |
| Provider cannot issue this | The chosen issuer does not issue that kind of document | Choose an issuer that does |
| Order is net-priced | A rule compares the order total, and this order is priced net | Use a condition that does not depend on the total |

A rule whose amount is in a different currency no longer holds the order (see Step 1). An order held for that reason before the upgrade keeps it until it is re-decided.

## When the document goes out

Routing decides which document and which issuer. When it is issued is set per issuer on the **Connections** page: by hand, once the order is paid, or in batches once a day. Batches are for invoices only. A fiscal receipt must exist at the time of the sale, so an issuer cannot be set to batch receipts.

## Things OpenLinker will never do

- **Guess.** If the setup does not produce exactly one answer, the order waits. A wrong document is a real tax document with the wrong details on it.
- **Issue two documents for one sale.** One order gets one originating document. A correction is a follow-up to an existing one, not a second document.
- **Change your rules.** Nothing is added, adopted or applied without you choosing it.
