# @openlinker/integrations-wfirma

wFirma adapter for OpenLinker: invoices, corrections, and the KSeF status and number that wFirma reports.

| Property | Value |
|---|---|
| **Adapter key** | `wfirma.api2.v1` |
| **Platform type** | `wfirma` |
| **Capability** | `Invoicing` |

> Not yet run against a live wFirma account (#4744). It is built from wFirma's API reference and automated tests.

wFirma sends documents to KSeF itself, when KSeF is switched on for the company. Its API has no action for that, so OpenLinker creates the document and then reads its status.

- Operator guide, settings and limits: [docs/setup-guide.md](./docs/setup-guide.md)
- Sub-capabilities: [docs/capabilities.md](../../../docs/capabilities.md)

## Credentials and config

```json
{ "accessKey": "...", "secretKey": "...", "appKey": "..." }
```

```json
{
  "companyId": "12345",
  "defaultPaymentMethod": "transfer",
  "bankAccount": { "id": "1", "accountNumber": "PL00...", "bankName": "mBank" }
}
```

Only `companyId` is required. The host is always `https://api2.wfirma.pl`.

## No second document

wFirma is not known to refuse a repeated `id_external`, and a search by it may miss a document created a moment ago. The adapter looks a document up before creating it, looks again when the answer is lost, and reports "not found" as "still unknown". It never answers `refused` for such a document, because that would let the operator issue it twice.
