# ADR-090: Buyer messages are per-channel sub-capabilities with metadata-only storage

- **Status**: Accepted
- **Date**: 2026-12-14
- **Authors**: @norbert-kulus-blockydevs

## Context

Operators answer buyers in every sales channel's own panel (#3521). The channels differ in kind, not degree: Allegro passes full conversations and claims, PrestaShop has customer threads but no reply email through its webservice, Amazon keeps messages in Seller Central and only lets an integration send a fixed list of message types per order, WooCommerce and Shoper have only order notes, Erli only a comment on a return, Shopify nothing beyond the checkout note. Message bodies are buyer PII.

## Decision

Buyer contact is modelled as six optional, guard-narrowed sub-capabilities of `OrderSourcePort`, advertised without dispatch: `BuyerThreadReader`, `BuyerMessageSender`, `OrderMessageTypeSender`, `OrderCustomerNoteWriter`, `BuyerReturnCommentReader`, plus the `buyerMessagesPanelName` declaration. A new core context, `buyer-messages`, polls each order-source connection every 5 minutes (`marketplace.buyerMessages.poll`) and stores thread **metadata only** (`buyer_message_threads`: kind, order, last message time and author, unread, claim status, deadline); bodies are fetched from the channel when a thread is opened, and the subject, buyer label and preview are stored only with `OL_STORE_PII=true`. A sweep longer than one poll keeps its `since` and resumes from a saved cursor (`buyerMessages.sweep` on `connection_cursors`); the watermark moves only when a sweep completes. Reading a thread is a side-effect-free GET; marking it read (in OpenLinker and, where the channel allows, in the channel) is an explicit `POST threads/:id/read` for admin and operator, sent only after the operator's own action (picking the thread, or a click or focus in the conversation on the order card), never because a page showed it. A thread stored before its order is imported is linked to the order on the next poll and when the order card is opened. The unread count per order is denormalised onto `order_records.unreadBuyerMessages` for the orders-list marker and filter, never a health bucket. The frontend renders one contact card whose branches read the capabilities, never a platform name. Deciding an Allegro claim stays a link to Allegro (D26); the inbox lists conversations only, checkout notes stay on the order page (D27).

## Alternatives considered

- **One `BuyerMessagingPort` every channel implements**: rejected; most channels would implement most methods as "not supported", and the UI could not tell "cannot" from "failed".
- **Store message bodies**: rejected; a second copy of buyer PII with its own retention, for text the channel already keeps.
- **Webhook-only intake**: rejected; Allegro has no messaging webhook, and a lost delivery would leave a buyer unanswered with no trace.

## Consequences

**Pros:**
- A channel gains messaging by implementing a sub-capability; core and the UI need no change.
- No message text is kept in OpenLinker unless PII storage is on, and then only a 160-character preview.

**Cons:**
- Opening a thread costs a channel request, and an unreachable channel cannot show its history.
- PrestaShop replies need the OpenLinker module 1.12.0 (`controller=buyermessage`), because only the module can write as a shop employee and send the shop's reply email.
- Files are sent only where the channel takes them in one call (Allegro); Amazon types that need a file are sent in Seller Central.

## Amendment: email to the address on the order (#4735)

InPost Von Halsky has no messages in its API. It gives each order its own email address and forwards mail in both directions between that address and the buyer (checked on the InPost test environment on 2026-12-30, #4658).

A seventh declaration, `OrderEmailReachesBuyer`, says this about a channel. The contact card then offers an email form (`reply: 'email'`), but only when the channel has no messages, message types or customer notes of its own. A channel that masks the address without forwarding mail must not declare it.

- **OpenLinker sends the email** from the default mailbox of the order's connection. The recipient is always the address on the order. The request cannot name one, so the endpoint cannot be used to mail anyone else.
- **OpenLinker keeps the text**, in `buyer_order_emails`. This departs from the metadata-only rule above, because no channel holds a copy that could be fetched. The recipient, the subject and the text are stored only with `OL_STORE_PII=true`, and both buyer data retention passes clear them.
- **One request sends one email.** The row is written under the client's request id before the mail server is called. A repeat finds the row. A row that stays `sending` is reported as "not known", never as sent or as not sent.
- **The buyer's answer goes to the mailbox**, not to OpenLinker, and the form names that address. Its sender is the address on the order, so a later change can match answers to orders.
