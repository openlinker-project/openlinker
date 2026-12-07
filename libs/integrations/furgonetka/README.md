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

## Tokens

- The access token lives 30 days. The refresh token is **single-use and rotates**.
- A refresh immediately invalidates the previous access token.
- Refresh runs under a per-connection lock in Redis. A process that loses the lock adopts the token its
  peer stored instead of spending the refresh token a second time.
- `invalid_grant` on refresh moves the connection to *needs re-authorization*.

## Session cap

Furgonetka allows 20 sessions per OAuth app and user. The 21st login silently invalidates the oldest
one. Every connect or re-authorization creates a new session, and Furgonetka offers no revoke endpoint.
If a seller authorizes the same app many times elsewhere, an OpenLinker connection can be logged out
and will ask for re-authorization.

## Company accounts

A user with several companies can pin one with `companyId` in the connection config. It is sent as
`X-Company-Id`. A wrong id answers 401 "Error company authentication". That is a configuration error,
so the connection is not marked for re-authorization.
