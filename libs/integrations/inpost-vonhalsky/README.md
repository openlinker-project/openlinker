# @openlinker/integrations-inpost-vonhalsky

InPost Von Halsky (InPost Buy) adapter for OpenLinker. Von Halsky is the marketplace inside the InPost
Mobile app. This is not the InPost shipping adapter: that one is
[`@openlinker/integrations-inpost`](../inpost/) and uses the ShipX API.

## Status

The package logs in, tests the connection, links the seller's offers to products and writes their stock. It
does not read orders or create offers yet.

| Property | Value |
|---|---|
| **Adapter key** | `inpost.vonhalsky.v1` |
| **Platform type** | `inpost-vonhalsky` |
| **Capabilities** | `OfferManager` (with `OfferLister`) |

## Setup

The [setup guide](./docs/setup-guide.md) is for the seller: the application in the Merchant Portal, the form
in OpenLinker, the offer link, the stock reserve and the shipping rule. This section is the reference.

The form in the OpenLinker UI is `/connections/new/inpost-vonhalsky`. It creates the connection with
`POST /v1/connections`:

**Credentials**:

```json
{ "clientId": "<client id>", "clientSecret": "<client secret>" }
```

**Config**:

```json
{ "environment": "stage", "organizationId": "<Organization ID>" }
```

| Field | Values | Notes |
|---|---|---|
| `environment` | `"stage"` \| `"production"` | Selects the API host and the login host. A connection cannot name a host itself. |
| `organizationId` | UUID | The *Organization ID* from the Merchant Portal. |
| `masterCatalogConnectionId` | UUID, optional | The connection that owns the product catalog. |
| `rateLimit` | optional | InPost publishes no limits, so the plugin sets no default. |

## Test connection

*Test connection* logs in and reads one order. It does not keep the order.

| Result | Cause |
|---|---|
| Unauthorized | InPost refused the client ID or the client secret. |
| Misconfigured | The keys are correct, but they have no access to this organization. |
| Missing permissions | InPost refused the scopes at login (`invalid_scope`), or the application does not have `api:orders:read`. |

The test does not check the write scopes. InPost shows a missing write scope only when OpenLinker
writes.

## How offers are matched

The `inpost-vonhalsky-offers-sync` task runs every 30 minutes. It reads the whole offer list and links each
offer to a variant. `OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED=false` in the worker's environment
turns it off.

- Only `PUBLISHED`, `SOLDOUT` and `PENDING` offers are linked.
- OpenLinker compares the offer's `externalId` with the variant SKU first, and then the EAN.
- A SKU or an EAN that two variants share links nothing.
- The SKU that InPost returns is not used. InPost can attach an offer to an existing product card, and then
  the SKU can belong to another seller.

## Stock

A stock write reads the offer, then sends `PATCH /offers/{offerId}` with the full quantity and the unit that
the offer already has. InPost refuses a quantity without a unit. The 200 answer is the confirmation. A read
in the next second can still show the old value.

## Tokens

- A token lives about 10 minutes. There is no refresh token, so OpenLinker logs in again.
- The token stays in the memory of the process. OpenLinker does not write it to the database or to Redis.
- When InPost refuses the keys during a job, the connection changes to *needs re-authorization*.

## Rules for adapter code

- Every call goes through `buildVonHalskyClient`. It uses the rate-limited transport of the connection.
- InPost has no idempotency keys. A write with a lost answer or a 5xx answer throws
  `VonHalskyAmbiguousWriteException`, and the job runner does not repeat it. Pass `idempotent: true` only
  for a write that is safe to send twice, for example an absolute stock value.
- The client repeats a read after a network failure, 500, 502 or 504. A 429 or a 503 goes to the job
  runner, which waits without using a retry attempt.
- Most offer writes run in the background and return a command id. `VonHalskyOfferCommandReader` reads
  the command. `finished` means that InPost processed the command. Read the offer to confirm the result.
  InPost forgets a command after 24 hours.
