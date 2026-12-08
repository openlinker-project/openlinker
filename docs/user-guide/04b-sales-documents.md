# Sales documents (routing)

OpenLinker never decides what a sale legally requires — that stays your call and
your accountant's. What it does is **execute the routing you configure**: given
an order, decide which document (an invoice, or a fiscal receipt) it gets and
through which connection, automatically, the moment the order settles. This
section walks through the Settings → **Sales documents** screens where you
configure that routing, and the per-order **Sales document** panel that shows
what happened (or explains why nothing did).

If you haven't set up an invoicing or fiscalization connection yet, do that
first — see [Invoices](./04-invoices.md#prerequisites) and
[Fiscal receipts](./04a-fiscal-receipts.md#prerequisites).

This page is the screen-by-screen walkthrough. Three shorter reference pages
sit alongside it and go deeper on one question each:

- [How OpenLinker decides which document a sale gets](../sales-documents-how-routing-decides.md) — the decision, in prose, for working out why one order got what it got.
- [Setting up a market](../sales-documents-setting-up-a-market.md) — a checklist for configuring a country the first time.
- [Sales document states](../sales-documents-state-reference.md) — every state an order can show, and what to do about it.

---

## The idea in one sentence

For every delivery country, and if you want for every sales channel, you tell
OpenLinker: *"an order like this gets that document, from that issuer."*
OpenLinker decides this for every order and issues automatically, unless you
choose to issue by hand.

---

## Prerequisites

- At least one **active** connection with `Invoicing` and/or `Fiscalization`
  enabled (KSeF, inFakt, Subiekt GT, Subiekt nexo, or eparagony.pl - see the two
  guides linked above).
- Knowing which of your order sources actually reports a **buyer tax ID**, if
  you plan to write rules that read one. All four sources can report it, but
  each only under its own condition: PrestaShop when the buyer filled in a VAT
  number on the address; Allegro and Erli when the buyer requested a VAT
  invoice; WooCommerce only if the store runs a supported VAT-number plugin. An
  order whose source said nothing has the tax number **unknown**: it matches
  neither "tax number given" nor "not given", so the country's last row decides
  for it. The rule composer marks the channels that never send it.

---

## The Sales documents screens

Open **Settings → Sales documents**. The page has four tabs: **Rules**,
**Countries**, **Connections** and **Gifts**. **Check orders** in the header
opens a preview of what orders get under the current rules.

![Sales documents - the Rules tab for Poland: the order counters, the country and channel pickers, four rules with their document and issuer, and the "Other orders from Poland" row](./images/04b-sales-documents-rules.png)

The header also shows two counters: how many orders **wait for a document** and
how many are **held**. Click either to open **Check orders** filtered to them.

### Rules

Pick a delivery country with the country picker. The rules card lists that
country's rules, top to bottom, and ends with the country's last row.

- **View** switches between the **Rule list** and **What an order gets (by
  channel)**. Both show the same rules. The list says what is set; the view by
  channel says what an order from each of your sales channels gets. Click a line to see an example
  order and the path of the decision.
- **Channel** narrows the page to one sales channel (one connection, for example
  one Allegro account). "No channel" covers orders added by hand or from a
  channel OpenLinker does not know; only rules with no channel condition match
  them.
- **Problems only** hides the lines that work.

#### A rule

**Add rule → New rule** opens the composer. A rule has conditions, a document
(invoice or receipt) and its issuer, and a start date.

- **All conditions must match at once.** A condition you do not add matches every
  order. You can use: sales channel (one or more connections, or all except
  some), payment method, buyer asked for an invoice, buyer gave a tax number,
  currency, and gross order amount in a range.
- **An unknown fact never matches.** If the channel did not say whether the buyer
  gave a tax number or asked for an invoice, a condition on it does not match,
  and the order falls to the next rule or the last row.
- **An amount is compared in its own currency, never converted.** An order in
  another currency does not match the amount condition and falls to the next
  rule.
- **From when.** A rule covers orders placed from its start date, including
  earlier ones still waiting for a document. Before you save, the composer says
  how many waiting orders it will cover. Issued documents never change.
- **Overlaps.** If two rules can match the same order, the composer says so
  before you save. Such a rule can be saved only as a **draft**: it does not work
  yet and does not block other rules. You enable it once nothing overlaps.
  Disabling a rule turns it back into a draft.

#### Template for Poland

**Add rule → From the template for Poland** asks three questions: who issues
receipts, who issues invoices, and what a business buyer gets under 450 PLN.
Before you accept, it shows how many waiting orders would get a receipt, an
invoice, or be held. Rules that would overlap with yours are accepted as drafts.
The template cites its public source and is not legal advice.

#### The last row: "Other orders from {country}"

The row under a country's rules decides for orders no rule matches. It has three
settings:

| Setting | What happens |
|---|---|
| A document and its issuer | Every unmatched order gets it |
| Like the other countries | The order gets what **Other countries** gets (set on the Countries tab) |
| Hold | The order waits without a document until you change something. Before you save, you see how many orders would stop |

A new country starts on **Like the other countries**. Adding a rule does not
change this row. Countries that had rules but no default before this release
were set to **Hold** on upgrade, so they behave exactly as before.

### Countries

One row per delivery country: its rules, its last row, and its orders in the
last 30 days. **Other countries** at the bottom is one setting that covers every
country with nothing set, and every country whose last row is "like the other
countries". Click a country to open its rules.

### Gifts

A free gift enters an order at 0.00 PLN. **Gifts** sets how it shows on the
invoice and the receipt. A sales channel can override it on its connection page,
in the **Gifts on documents** tab.

### Connections

One row per issuer (invoicing or fiscal receipt connection) with **when** it
issues:

| Mode | Meaning |
|---|---|
| Manually | The document waits in the order until someone clicks **Issue** |
| After payment | The issuer issues the document once the order is paid |
| In batches | Invoices only: once a day at a set time, all at once. A receipt goes out at the sale, so it has no batches |

A change applies to all documents of that issuer. The confirmation says how many
waiting orders it affects before you save.

---

## Check orders

**Check orders** is a preview of what orders get under the current rules;
nothing is issued there. Its tabs are **Waiting for a document**, **Issued** and
**All**, with filters for country, channel, payment, tax number, invoice
request, currency and amount.
Open an order to see the path of the decision: the facts OpenLinker had, each
rule of the order's channel and why it matched or not, and which row decided.

An order is in one of two states:

- **Waiting for a document** - it will get one: it waits for payment, for a batch
  or for someone to issue it by hand.
- **Held** - without a change to the settings it gets nothing. There are two
  reasons, each with its own fix:
  - **Rules overlap** - the order matches two enabled rules. **Fix the rule**
    opens one of them with the other marked beside it; narrow a condition.
  - **Nothing set** - no rule matches and the last row (or Other countries) says
    **Hold**. Set the last row, or add a rule that covers the order.

Orders already held as "no matching rule" before you add a last row keep that
reason until they are decided again.

---

## The order-level Sales document panel

Every order's detail page ([Orders](./06-orders.md#order-detail)) carries a
**Sales document** panel reporting what routing decided for that specific order.
[Sales document states](../sales-documents-state-reference.md) is the full
reference; the states below are the ones you will meet most.

### Held - no document without a settings change

If routing cannot give the order a document, the panel shows one red **Order
held** card with the reason: **Rules overlap** or **Nothing set** (see
[Check orders](#check-orders)). **Why held** lists the facts OpenLinker had and
each rule of the order's channel with the reason it matched or not.

The card's button goes to Settings → Sales documents. For overlapping rules,
**Fix the rule** opens the composer on one of them with the other marked beside
it. For "Nothing set" it opens the country's last row (**Set the rest of the
orders from {country}**), or **Set the rest of the world** when the order went
on to Other countries.

The held card is all the panel shows: issuing by hand is not offered until the
setting is fixed.

### Not issued — issuing by hand

Where the connection is configured to issue by hand, the panel says nothing is
wrong: *This connection issues sales documents by hand. Nothing is wrong - no
document is issued automatically here. Issue this one whenever you are ready.*

Issuing by hand is a **secondary** path, so it sits behind a collapsed
disclosure — **Issue or register manually instead** — beneath the routing block
and its two actions. Open it and both halves are there, one for an invoice and
one for a fiscal receipt, because either, or neither, may apply to a given
order:

![Sales document panel in the "nothing issued" state with the manual disclosure expanded: the "This connection issues sales documents by hand." block with Fix routing settings and Set a primary, then an "Issue or register manually instead" disclosure holding an "Issue on" connection picker, a document-type picker and an Issue invoice button, and below it a Register on picker with a Register receipt button](./images/04b-order-panel-not-issued.png)

Each half notes that it **applies to this order only** — issuing here changes
nothing about the market's routing. The connection pickers appear only where
there is more than one candidate to choose between.

The same disclosure is how you issue by hand from any not-issued state that
is not held. It is not exclusive to a manual connection.

Only one of the two can be exercised per order. Once either has been used, the
other simply disappears from the panel, because an order gets **one**
originating sales document, never both. For an issued invoice the rule is
spelled out under **Why this document** at the bottom of the panel.

### In progress

Once you (or auto-issue) trigger a registration, the panel's heading switches to
**Registering** and the page keeps polling for the result. Registering continues
even if you navigate away, and the panel says so:

![Sales document panel headed "Fiscal receipt · Registering". Because this order already carries a receipt, the body renders the "This order already has a document" notice](./images/04b-order-panel-registering.png)

### Issued — the lifecycle stepper

Once a document is issued, the panel's heading names the **document type and the
stage it has reached**, and the body shows a **lifecycle stepper** and every
provider-reported field. The connection that issued it is already in the
heading, so it is not repeated in the body; **Why this document** at the
bottom of the panel explains where every further action goes. Two lifecycle
states, from two different invoices:

**An invoice submitted, awaiting the tax authority's clearance** —
*Invoice · Awaiting clearance*:

![The Sales document panel for an invoice awaiting clearance: an "Issued by" card, a two-step stepper with Issued done and "Awaiting the authority" in progress, clearance reading KSEF: SUBMITTED, an Issue correction disclosure, and a warning that this order has documents on more than one connection](./images/04b-order-panel-awaiting-clearance.png)

That capture also shows a state worth recognising: a **warning that the order
has documents on more than one connection**, naming the other one. An order is
meant to get exactly one originating document, so OpenLinker shows the most
recent record and asks you to check both providers and correct whichever should
not have been issued.

**Another invoice, after KSeF accepted it** — *Invoice · Cleared*:

![The Sales document panel for a cleared invoice: both stepper steps done, the second labelled Cleared, clearance reading KSEF: ACCEPTED, and the UPO and FA(3) document rows now available with Preview / Download actions](./images/04b-order-panel-cleared.png)

Note the two words for one thing: the panel's own heading and stepper say
**Cleared**, while the clearance field reports the authority's own answer,
**KSEF: ACCEPTED**. The Invoices pages use the authority's word throughout, so
expect *Accepted* there.

A **fiscal receipt**, once registered, has no clearance step — it is a single
terminal state with every field the provider returned:

![Sales document panel: Fiscal receipt · Registered — receipt number, signing identity, registered timestamp and a link to open the receipt, plus a note that the registration is final](./images/04b-order-panel-receipt-registered.png)

Note the receipt panel's own honesty: **"This registration is final and cannot
be corrected here."** Unlike an invoice, a fiscal receipt has no correction
primitive in OpenLinker — talk to your provider directly if one is needed.

### Issuing a correction

An issued **invoice** (not a receipt) can carry a correction — a new document
linked to the original, never an edit of what was already issued. The action is
visible in both invoice screenshots above; it walks you through a per-line
correction, the same flow documented in
[Invoices → Issuing a correction](./04-invoices.md#issuing-a-correction).

---

## How auto-issue actually decides (so you can predict it)

Put together, this is the decision an order goes through:

1. The **rules of the delivery country**, only those that apply to the order's
   channel. Exactly one matches → its document, from its issuer.
2. Two or more match → the order is **held** (rules overlap). A wrong pick on a
   fiscal document is a legal event, so OpenLinker never picks one.
3. None matches → the country's **last row**: its document, or **Other
   countries**, or **hold**.
4. **Other countries** gives its document, or holds.
5. The issuer's mode decides **when**: by hand, once paid, or in a batch.

A connection marked "primary" before this release no longer takes part. On
upgrade it became the document of **Other countries** (unless Other countries
already had a document or a rule of its own), so orders that relied on it keep
getting the same document.

---

## What's next

→ **[Listings & Offers](./05-listings.md)** — create marketplace offers from
your synced catalog

Need the connection-level detail first? See **[Invoices](./04-invoices.md)**
and **[Fiscal receipts](./04a-fiscal-receipts.md)** for the Invoices list,
invoice detail page, and the fiscal-receipt connection setup this routing
depends on.
