# Fakturownia setup guide

OpenLinker issues invoices and corrections in your Fakturownia account. Fakturownia sends them to KSeF, and OpenLinker shows the KSeF status, number and UPO.

> The KSeF part (sending, status, number, UPO) was built from Fakturownia's documentation and automated tests. It has not been run against an account connected to KSeF. Issuing, repeats and corrections were checked on a live account on 2026-12-29.

## Before you start

1. A Fakturownia account with your company data filled in. Seller data and document numbers come from Fakturownia.
2. Your company connected to KSeF in Fakturownia: Settings, Integrations, KSeF. Without it invoices are issued but not sent, and OpenLinker says so on the document.
3. The API token: Settings, Account settings, Integration, API authorisation code.

## Connect

1. In OpenLinker open **Connections**, **Add connection**, **Fakturownia**.
2. Enter a name, the account name (`my-company` from `https://my-company.fakturownia.pl`; pasting the whole address works) and the API token.
3. Choose the default payment method. It is used when the order does not say how the buyer pays.
4. Select **Connect Fakturownia**. The connection is tested at once.
5. Pick the bank account for transfer invoices. Without a choice Fakturownia prints every account your company shows on invoices.

A wrong token and a wrong account name give the same answer from Fakturownia, so the message names both.

## Settings you may need

They are on the connection page.

| Setting | When |
|---|---|
| Legal basis for VAT exemption | You sell items with the `zw` rate. Without it such an invoice is refused before it is sent. |
| Reason for the np rate | You sell items with the `np` rate. Same rule. |

## Invoices and corrections

- Issue from the order, by hand or automatically, as with any other invoicing provider.
- Asking for the same invoice again, also after a timeout, does not create a second one. A direct API call has to send its own `idempotencyKey` for that: every call without one is a new document.
- **Issue a correction** on the document changes the quantity or price of its lines. The buyer stays the one on the original.
- Allowed VAT rates: 23, 8, 5, 0, `zw`, `np`, `oo`. A line without a rate is refused: set the rate on the product in the shop.

## KSeF status

| In Fakturownia | In OpenLinker |
|---|---|
| `ok` | Accepted, with the KSeF number and the UPO |
| `processing`, `offline`, `status_check_error` | Being sent |
| `server_error` | Being sent, with a note: Fakturownia does not retry by itself, so send the document again there |
| `send_error`, `offline_error`, `duplicate_error`, `blocked_403_error` | Rejected, with the reason |
| `not_connected`, `not_applicable`, empty | Not sent to KSeF |

OpenLinker refreshes the status in the background. The UPO can appear up to an hour after acceptance.

## Not included

Advance and final invoices, proforma, receipts, webhooks, payment sync, sending by email from Fakturownia, resending to KSeF from OpenLinker, and choosing a company department (the account's default one is used).
