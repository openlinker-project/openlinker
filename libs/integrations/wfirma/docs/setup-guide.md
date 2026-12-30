# wFirma setup guide

OpenLinker issues invoices and corrections in your wFirma account. wFirma sends them to KSeF, and OpenLinker shows the KSeF status and number.

> This integration was built from wFirma's documentation and automated tests. It has not been run against a live wFirma account yet (#4744).

## Before you start

1. A wFirma account with your company data filled in. Seller data and document numbers come from wFirma.
2. The access key and the secret key: in wFirma open Settings, Security, Applications, API keys. The secret key is shown once.
3. The application key (`appKey`): you get it from wFirma support. It is not in the panel.
4. The company ID: the number of the company that issues the invoices. One wFirma account can have several companies.
5. KSeF switched on for the company, and the user who created the keys authorised in KSeF. In wFirma: Przychody, KSeF i integracje.

The first 1000 documents a month created through the API are free in wFirma.

## Connect

1. In OpenLinker open **Connections**, **Add connection**, **wFirma**.
2. Enter a name, the three keys and the company ID.
3. Choose the default payment method. It is used when the order does not say how the buyer pays.
4. Select **Connect wFirma**. The connection is tested at once.
5. Pick the bank account for transfer invoices.

## Invoices and corrections

- Issue from the order, by hand or automatically, as with any other invoicing provider.
- Asking for the same invoice again does not create a second one.
- If wFirma does not answer and the document cannot be found, OpenLinker marks the outcome as unknown and does not send it again. Check in wFirma whether the document exists.
- **Issue a correction** on the document changes the quantity or price of its lines. If the document was also corrected in wFirma itself, issue the next correction there.
- Allowed VAT rates: 23, 8, 5, 0 and `np`. Lines with `zw` or `oo` are refused before anything is sent: wFirma's API reference does not say how to pass their details.

## KSeF status

| In wFirma | In OpenLinker |
|---|---|
| KSeF number present | Accepted, with the number and the PDF |
| No number yet, up to 3 days after issuing | Waiting for KSeF |
| A KSeF status, but no number | Waiting for KSeF |
| Nothing about KSeF after 3 days | Not sent to KSeF |

wFirma sends documents in batches, a few minutes after issuing. OpenLinker refreshes the status in the background. The PDF is offered after the KSeF number arrives, because until then wFirma returns a transaction confirmation instead of the invoice. A KSeF rejection is not shown as one: wFirma does not document its codes, so such a document keeps waiting. Check it in wFirma.

## Common errors

| Message | What to do |
|---|---|
| wFirma refused the keys | Check all three keys. After too many attempts wFirma blocks sign-in for 5 minutes. |
| No permission for this action | Give the wFirma user access to invoices. |
| This wFirma user is not authorised in KSeF | wFirma created nothing. Authorise the user in KSeF in wFirma, then issue again. |

## Not included

Advance and final invoices, proforma, receipts, OSS rates, webhooks, payment sync, sending by email from wFirma, UPO, and signing in with OAuth 2.0.
