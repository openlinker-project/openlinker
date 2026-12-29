# Setting up a market

A fresh OpenLinker issues no sales documents at all. That is deliberate: which document a sale owes is a question about your business and your tax obligations, so nobody but you can answer it.

This page gets you from an empty setup to one that issues documents.

> Why an order got the document it got: see [How OpenLinker decides](./sales-documents-how-routing-decides.md).
> What a state on an order means: see [Sales document states](./sales-documents-state-reference.md).
>
> Screen-by-screen walkthrough of the same screens, with captures: see the user guide's [Sales documents (routing)](./user-guide/04b-sales-documents.md).

Everything below happens on **Settings → Sales documents**, which has three pages: **Rules**, **Countries** and **Connections**. **Check orders** lists what the waiting orders will get, and why.

## What a market is

A market is a country your orders are delivered to, plus your decision about what a sale there gets.

There is also one special market, **Rest of world**. It is used for any country with nothing set, for any country whose last row says *Like the other countries*, and for orders with no delivery country at all. It has rules and a last row like any other market.

## Step 1: see which markets you actually need

You do not have to guess. OpenLinker knows which countries your orders are delivered to, so any country that orders arrive from appears in the market list with a count, whether or not you have set it up:

> **PL** — 47 orders in the last 30 days, 0 rules configured
> Nothing issued · No routing anywhere

A market listed like this is **not an error**. It means nobody has made a decision about it yet. Nothing is lost while it waits: no document is created, and one will be as soon as the market can answer.

Start with the markets that have the most orders.

## Step 2: connect an issuer, and say when it issues

A market can only issue what one of your connections can produce. You add an issuer of invoices or receipts in **Integrations**; it shows up on the **Connections** page once invoicing or fiscalisation is enabled on it. Which document it issues for which orders is decided by your rules and last rows, not on the connection.

On the **Connections** page, each issuer has one setting, **When it issues**:

- **By hand**: the document waits in the order until someone clicks *Issue*. This is a valid way to work.
- **After payment**: it issues by itself once the order is paid.
- **In batches**: it issues once a day at a set time. **Invoices only.** A fiscal receipt must exist at the time of the sale, so an issuer cannot be set to batch receipts.

There is no "goes first" connection any more. If you used one, it became the Rest of world last row when you upgraded.

A connection that needs signing in again cannot issue anything, and says so.

## Step 3: choose rules and the last row

For each market you have two tools.

**The last row**, *Other orders from <country>*, is the simple case: *everything from this country that no rule covers gets this document from this issuer.* If one document covers every sale in a market, set the last row to that document and stop. It can also say **Hold** (those orders wait, on purpose) or **Like the other countries** (they go to Rest of world, which is where a new country starts).

**A rule** is for when it depends: *when these things are true, issue this instead.* A rule can ask about the sales channel, the payment method, whether the buyer wants an invoice, whether the buyer gave a tax ID, the order total and the currency. Use a rule when some sales in a market need a different document from the rest, for example per sales channel.

A new rule can be saved as a **draft** first: it does nothing until you enable it. A rule covers orders placed from its start date. When you save rules or a last row, the orders from the last 30 days that still wait for a document are re-decided; above 50 such orders you are asked to confirm first.

One limit to know before you start:

- **Only one rule may match an order.** Rules have no priority, so if two match, the order is held rather than one winning. The composer checks for overlaps before you save, and a rule that overlaps an enabled one can only be saved as a draft. Keep conditions narrow enough that they cannot overlap.

## Step 4: check what the market now issues

**Check orders** shows what each waiting order gets under your current setup, worked out the same way as when a document is issued, and which ones are held and why. On the **Rules** page, the view by channel shows what an order from each channel gets. Read it back before you move on.

If an order is held, the reason is next to it, and [How OpenLinker decides](./sales-documents-how-routing-decides.md) has the fix for each one.

## A market that should issue nothing

Some markets genuinely need no document from OpenLinker. Say so explicitly: set that country's last row to **Hold** with no rules. Its orders then wait without a document on purpose, and you can change the row at any time.

This matters because otherwise that market looks identical to one nobody has configured, and it will keep drawing your attention forever.

## Suggested setups

Where we have researched public guidance for a market, the market offers a suggested setup you can read before adopting. Nothing is applied until you adopt it, and nothing is ever adopted automatically.

**Today Poland is the only market with any guidance.** A market without one simply starts with no rules, and that is not a hint that something is missing on your side.

### Before you adopt the Poland template

The Poland template is a short wizard with three questions: who issues receipts, who issues invoices, and what a business buyer gets under 450 zł. Before you adopt it, you see how the waiting orders would split. Its rules ask **whether the buyer gave a tax ID**.

Whether OpenLinker can answer that depends on where the order came from. All four sources can report it, but each only under its own condition: PrestaShop when the buyer filled in a VAT number on the address; Allegro and Erli when the buyer requested a VAT invoice; WooCommerce only if the store runs a supported VAT-number plugin. An order whose source asserts nothing about it leaves the condition neither true nor false, so the rule does not fire for that order.

So if you adopt the template as it stands, it is **live only for the orders whose source actually recorded a tax ID and dormant for the rest**, depending on your own mix of connections and on how your buyers check out. The rule composer warns when a rule reads the buyer's tax ID and shows how many waiting orders do not report it, so you can check whether the gap matters for you. The template is still worth reading, because it shows the shape a Polish setup takes and cites its source. Keep the country's last row set to a document alongside it, so an order from a source that cannot answer the condition still gets one instead of being held.

None of this is legal advice. Review any suggested setup with your accountant before relying on it.

## When you are done

- Every market that receives orders has a decision: a document, or *no document by choice*.
- **Rest of world** has a last row, or you have accepted that orders from anywhere else, and orders with no delivery country, are held.
- **Check orders** reads back what you expect.
