# @openlinker/integrations-fakturownia

Fakturownia adapter for OpenLinker: invoices, corrections, and the KSeF status, number and UPO that Fakturownia reports.

| Property | Value |
|---|---|
| **Adapter key** | `fakturownia.api.v1` |
| **Platform type** | `fakturownia` |
| **Capability** | `Invoicing` |

Fakturownia sends documents to KSeF itself. OpenLinker creates the document with `gov_save_and_send` and then only reads its status.

- Operator guide, settings and limits: [docs/setup-guide.md](./docs/setup-guide.md)
- Sub-capabilities: [docs/capabilities.md](../../../docs/capabilities.md)

## Credentials and config

```json
{ "apiToken": "<Fakturownia API token>" }
```

```json
{
  "subdomain": "my-company",
  "defaultPaymentMethod": "transfer",
  "bankAccount": { "id": "1", "accountNumber": "PL00...", "bankName": "mBank" },
  "annotationsDefault": { "exemptionBasis": { "kind": "statute", "text": "art. 113 ust. 1 i 9 ustawy o VAT" } },
  "npTaxKind": "export_service"
}
```

Only `subdomain` is required. The host is always `https://{subdomain}.fakturownia.pl`.
