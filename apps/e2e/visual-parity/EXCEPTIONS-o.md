# Slice o (order tab "Wysyłka i dokumenty") - 1440 light only

Run: `node apps/e2e/visual-parity/run.mjs --page order --vp 1440 --theme light --out visual-parity/out-o` (images under
`out-o/order/<id>__<role>__1440__light/{mock,app,diff}.png`, not committed). The mock used is the one with the "biuro" copy removed
(`pb7-copy` merged into this branch). The compared block is the tab's own content: the two cards (`.b7-order__cols` vs
`.order-ship-docs`) and the shipping-notice section. The mock's page chrome (no sidebar, trimmed header, demo note) is not an app state;
the app block is pinned to the mock's 1056 px width, and the clip is snapped to whole pixels. Both sides render grey (not LCD) text.

## Final result (round 5): 120 entries, 110 pass, 10 fail
Remaining: carrier-reject operator + admin (1px, entirely inside the open provider-details body under the card: the mock's detail rows are 0.1-1px
shorter per row; the carrier error list itself now matches); doc-blocked x3 (accepted: the app keeps its actionable remedy under the card);
doc-reject and doc-unconfirmed operator, ksef-waiting and ksef-rejected operator (accepted: controls the API forbids an operator);
doc-request operator (1.06%: the mock's "eparagony.pl sends to KSeF" sub-label on an invoice that is only on request has no source in the app).
Round 5 fixes: carrier errors that name fields render as a field/reason list; on-request wording and button come from the card; unknown
document fixture is a record with an unrecognised status; notice error code uses the mono font. Gates: `pnpm --filter @openlinker/api type-check` is clean
after building the libs; jest on the touched api specs passes (bench label service, bench documents service, bench label and shipment-door controllers,
printability, no-parcel-commit-route, bench-never-issues, packer-exclusion, route-authorization-coverage). The shipment door controller moved to
`bench/shipment-door/` so the bench route scan (which enumerates `bench/http`) keeps meaning "the bench's own writes".

## Round 4 result (120 entries): 107 pass, 13 fail
Fail: carrier-reject operator+admin (1px: the mock lists the carrier error as `field message` in a code list); doc-blocked x3 (the app keeps its
remedy text and "rate is read on sync" alert under the card, the mock stops at the card; the mock also has "Wystaw ponownie"); doc-reject and
doc-unconfirmed operator (the mock shows an operator "Spróbuj ponownie" - fiscal register is admin-only in the API, so the app has none);
doc-request operator+admin and doc-unknown admin (callout and button wording, about 1%); ksef-waiting and ksef-rejected operator (2px: the
mock shows an operator the email / resend controls the app withholds); channel-reject admin (2px, the notice error-detail line).
Done in round 4: shared `assessInvoicePrintability` (bench read + order invoice read, spec added, `printable` / `verificationUrl` on
`GET /orders/:id/invoice`), `POST /shipments/:shipmentId/label/replace` (admin, operator) sharing the bench replacement core and lock, specs
(service, controller, int-spec for auth/404/400), "Zmień rozmiar" in the label card's overflow menu mounting the bench dialog on the shipment
route (+ dialog test), rejected / in-doubt / on-hold receipt wording from the card, fact rows at the mock's normal line height.
Size dialog states are NOT compared: in the mock the order page cannot open its SizeDialog at all (`LabelPanel` ignores its `onSize` prop; the
dialog opens only from the demo panel's state), so there is no reachable mock state to shoot. The dialog itself is mounted and tested.

## Round 3 update (120 entries = 40 states x 3 roles): 90 pass; 20 are 0.02-0.5% but 1-2 px off in height
(carrier-reject, channel-reject admin, ksef-rejected/waiting operator, prov-subiektGt, wz-*); 10 are over 0.5% with equal height
(doc-reject/blocked/unconfirmed/request/unknown, wording); 9 are doc-link / doc-notPrintable (see 1 below).
Done this round: rejection reason inline (`clearanceDetail`), warehouse-release row from the invoice read, Subiekt GT fixture
(`platformType: subiekt-gt`), notice outcomes after close (4 states) and the no-shop-copy state, the 3 timeouts rerun, row-height rules for
code / number / no-carrier rows, unit tests updated by reading.
NOT done: (a) provider-side printable/verificationUrl on the order's invoice read: the derivation lives in the bench documents service
(`assessPrintability`, apps/api) and needs adapter resolution; moving it behind a shared service and onto the order read is a backend change I did not
make. (b) "Zmień rozmiar" on the order page: the dialog posts to the bench's work-scoped replace route (`/bench/work/:id/documents/label/replace`);
an order has no work id on that page, so mounting it needs a shipment-scoped replace endpoint first. (c) "Wyślij ponownie do KSeF" for an eparagony
invoice: shown only where the existing `resendKsef` handler is wired (provider supports resubmission); the mock's button is a fiction for eparagony.

## Totals of the first round (35 states x operator/admin/viewer = 105 entries)
- 53 pass (diff <= 0.5% and equal height).
- 23 are under 0.5% (0.04-0.27%) but 1 px off in height (sub-pixel row heights): carrier-none, carrier-reject, doc-invoice, ksef-waiting,
  prov-eparagony/infakt/ksef/subiektNexo.
- 26 are over 0.5%, listed below. 3 were runner timeouts on a loaded machine (doc-batch admin/viewer, doc-request operator): rerun.

## Deliberate product rules
- **Packer**: not an app state. A packer never sees /orders/:id; the whole admin shell redirects a packer to /bench (#3096). The mock's
  packer view of this tab has no app counterpart. Excluded (lead decision).
- **Receipt "Wyślij ponownie" for an operator**: the mock offers it; the send route (`POST fiscal-registrations/:id/send-email`) is admin-only,
  so the app has no control for an operator. The mock's button is hidden in the catalog for that case (commented in `order-o.mjs`).
- **Provider details with no shipment** (`stage-outside`, `carrier-off`): the mock draws "Szczegóły od <carrier>"; with no carrier shipment the
  app has no carrier data to put in it. Hidden in the mock for those two states (commented).

## Not matched, with cause
1. `doc-link`, `doc-notPrintable` (6.4-7.2%, height 497 vs 468): the mock's link-only / not-printable invoice stages come from provider traits
   (`verificationUrl`, `printable`) the order page does not have: `to-sales-document-card-input.ts` always derives `printable` from status.
   In the app these resolve to a normal issued invoice. Needs provider data on the invoice read, not a fixture.
2. `prov-subiektGt`, `wz-released`, `wz-notReleased` (13-15%, 534-540 vs 468): the mock draws "Wydanie z magazynu" and "Szczegóły od Subiekt GT"
   rows. The invoice read here carries `warehouseReleaseOutcome` / `warehouseReleaseNumber`, but the panel did not render the row or the
   plugin details for this fixture (fixture wiring unfinished; not verified as an app bug).
3. `ksef-rejected` (4%): the mock's callout quotes the authority's reason inline and offers "Wyślij ponownie do KSeF" plus "Otwórz podgląd";
   the app shows its generic fix line and only "Pobierz PDF" (no resubmit capability for this provider in the fixture, and the view action is a
   download, so the mock's "Otwórz podgląd" label would misdescribe it).
4. `doc-reject`, `doc-blocked`, `doc-unconfirmed`, `doc-request`, `doc-unknown` (1-3%, heights equal): callout and fact-row wording differs from the mock's
   provider-specific sentences ("Seria numeracji FV/eP nie istnieje" etc.); the app prints the stored failure text and its own neutral copy.
   Fixtures here are approximations of what the mock settles to, not verified row by row.
5. `carrier-reject` (0.2%, 657 vs 656): the mock formats the carrier's error as a `receiver.phone` code plus message in a list; the app prints the
   carrier's text as one line.

## Not covered (about 60 of the 252)
Size-dialog outcomes (12) and the dialog / confirm boxes (5), x roles: the order page has no "Zmień rozmiar" flow at all
(the label card's change-size action exists on the bench only), so there is nothing in the app to compare. Channel / mirror notice
outcomes after close (6) were not filled either (they need the box closed in the mock plus stored shipping-notice outcomes).

## App changes made in this slice
Heading gap and row heights of the order cards, tracking copy control (shared `CopyCode`), pickup caption/point and parcel before a label exists,
carrier chip from routing, "regułę wysyłki: <channel>, <method>", short dates without the current year, cancelled callout with the day, fix-it
actions as card buttons, unmapped callout with the channel, document card: rule name row, "Do klienta" row, preview/print from the receipt's own
artefacts, provider short names, print/open for every office role on invoices, settled routing disclosure removed, pending receipt copy, InPost
details label (Paczkomat / PaczkoPunkt). Unit tests that referenced the removed takeover / disclosure copy were not updated (no local test runs).
