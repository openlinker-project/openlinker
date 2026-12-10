# @openlinker/integrations-furgonetka

Furgonetka.pl shipping broker adapter for OpenLinker. One Furgonetka account gives access to many
carriers (DPD, InPost, UPS, DHL, Poczta Polska, GLS, ORLEN Paczka, FedEx, ...) behind one API and one
prepaid balance.

## Setup

1. In the Furgonetka panel (sandbox: `sandbox.furgonetka.pl`, production: `furgonetka.pl`) open
   *Integracje -> API* and create an OAuth application.
2. Register the redirect URI exactly as OpenLinker will send it:
   `${WEB_URL}/integrations/furgonetka/connect/callback`, or the value of `OL_FURGONETKA_REDIRECT_URI`.
3. Set on the API deployment:
   - `OL_FURGONETKA_CLIENT_ID`
   - `OL_FURGONETKA_CLIENT_SECRET`
   - `OL_FURGONETKA_REDIRECT_URI` (optional)
4. In OpenLinker: *Connections -> New -> Furgonetka*, pick the environment, and authorize in Furgonetka.
5. Accept the carrier regulations and top up the balance in the Furgonetka panel. Without accepted
   regulations every order fails with 409, and without balance every order is refused.

## Test connection

*Test connection* reads `GET /account/services`, then `GET /account/balance?items=1` (read-only).
OAuth has a single scope (`api`), so there are no scopes to compare. Instead:

- each default carrier service in the config (`defaultServices.kurier`, `defaultServices.pickup`) must
  be a carrier service on the account; one that is not fails the test as a missing permission named by
  its code. Nothing is required when no default is set.
- a balance of zero or less with no credit left is listed as unchecked (orders would be refused until
  you top up); it does not fail the test.
- acceptance of the carrier regulations is always listed as unchecked: Furgonetka shows it only as a
  409 when the first order is placed.

## Tokens

- The access token lives 30 days. The refresh token is **single-use and rotates**.
- A refresh immediately invalidates the previous access token.
- Refresh runs under a per-connection lock in Redis. A process that loses the lock adopts the token its
  peer stored instead of spending the refresh token a second time.
- `invalid_grant` on refresh moves the connection to *needs re-authorization*.
- The app's `OL_FURGONETKA_CLIENT_ID` / `OL_FURGONETKA_CLIENT_SECRET` are copied into each connection's
  encrypted credentials at authorization, and the refresh request authenticates with that copy (the
  worker, which refreshes too, does not read these env vars). Rotating the app secret therefore does not
  reach existing connections: their next refresh is refused and every Furgonetka connection must be
  authorized again. Plan a secret rotation as a re-authorization of all Furgonetka connections.

## Session cap

Furgonetka allows 20 sessions per OAuth app and user. The 21st login silently invalidates the oldest
one. Every connect or re-authorization creates a new session, and Furgonetka offers no revoke endpoint.
If a seller authorizes the same app many times elsewhere, an OpenLinker connection can be logged out
and will ask for re-authorization.

## Company accounts

A user with several companies can pin one with `companyId` in the connection config. It is sent as
`X-Company-Id`. A wrong id answers 401 "Error company authentication". That is a configuration error,
so the connection is not marked for re-authorization.

## Labels

Connection config used by the shipping adapter:

- `senderAddress` - required before the first label (`{ name?, company?, street, postcode, city,
  countryCode, email, phone }`).
- `defaultServices` - `{ kurier, pickup }`, each a Furgonetka service id (or code such as `dpd`), used
  when the routing rule names no service. With neither, a label fails with `preflight.missing-service`.
- `codIban` - required for cash on delivery.

Methods are `kurier` and `pickup`; the service decides the carrier and the point network. ORLEN Paczka is
point only. A label is bought in three steps (cart, order command, read); the order command id is derived
from the shipment, so a retry after a lost answer adopts the package the first attempt ordered instead of
paying twice. Dimensions are always required; the declared value is sent only when given.

Cancelling an ordered package makes Furgonetka put a `waiting` copy in the cart; the adapter deletes it.

## Tracking

- Status poll `furgonetka-shipment-status-sync` every 30 minutes
  (`OL_FURGONETKA_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED`, `..._INTERVAL_CRON`, `..._PAGE_LIMIT`).
- Webhook at `/webhooks/furgonetka/<connectionId>`, verified by the `control` md5. *Install webhooks* needs
  `openlinkerCallbackBaseUrl` in the connection config. Furgonetka accepts a webhook URL of at most 100
  characters and the path with the connection id takes 57, so the callback base URL may be 43 characters at
  most (for example `https://openlinker.example-shop.pl`). Furgonetka holds one webhook per account, so a
  second connection on the same account takes it over. Install first runs Furgonetka's check-command
  (Furgonetka POSTs a test delivery to the URL, which must be public and answer 200), then saves the
  notification settings. Saving replaces the account's notification settings: the webhook is switched on
  for every tracking state, and the e-mail on cancellation stays on. Without a webhook the status poll
  still records every status change, only later.
