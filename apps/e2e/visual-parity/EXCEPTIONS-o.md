# Slice o (order tab "Wysyłka i dokumenty") - exceptions, 1440 light

Measured with `node apps/e2e/visual-parity/run.mjs --page order --vp 1440 --theme light --out visual-parity/out-o`
(images under `out-o/order/<id>__<role>__1440__light/{mock,app,diff}.png`, not committed).
Compared block: the two cards (`.b7-order__cols` vs `.order-ship-docs`) and the shipping-notice section. The mock's
page chrome (no sidebar, a trimmed header, the demo note) is not an app state and is not compared; the app block is
pinned to the mock's 1056 px content width because the app has a 252 px sidebar.

Result: 33 entries (11 states x operator/admin/viewer), 0 pass, 33 over the 0.5% threshold
(1.8% - 18%). Packer: not an app state, a packer session is redirected from the whole admin shell to /bench
(`authenticated-app-layout.tsx`, #3096), so the mock's packer view of this tab has no app counterpart (decision for the lead).


## App fix made
- `.order-ship-docs__h` margin 24px -> 0: the mock's heading sits 8 px above its card (the column grid gap), the app had 32 px.

## Remaining differences, by cause (each is app work on a SHARED component, left for the lead)
1. Tracking number has no copy control in the app (`features/shipments/components/label-card.tsx` renders a bare `<code>`; the
   mock's `CopyCode` button). Affects every state with a label: default, stage-dispatched/inTransit/delivered.
2. Pickup caption: mock "wybrany przez kupującego", app "(wybrane przez operatora)" (`order-shipment-panel.tsx` derives it from the
   carrier plugin's `pickupPointResolvesAsync`; the mock always says buyer). Fixture cannot reach the mock copy.
3. Dates: mock "27 lis, 16:05" (no year) for handed-over/delivered, app `format.dateTime` prints the year. Registered date likewise.
4. Document column: mock "Dlaczego ten dokument" = rule NAME (`reguła „Bez NIP → paragon"`), app generates a sentence from the
   matched rule or prints a dash; mock receipt has a "Do klienta" row ("link do e-paragonu w e-mailu, 14:42") the app never renders for
   fiscal receipts (`mailed` is only passed for invoices); mock has "Otwórz podgląd" / "Wyślij ponownie" actions on an issued receipt.
5. Carrier row on a state with no shipment (off / shop / none / outside): the mock still prints the chosen carrier chip, delivery
   method, pickup point and parcel size; the app shows an empty Przewoźnik or just the address. Callout copy differs too
   (off: "InPost ShipX jest wyłączony / Etykieta nie kupi się sama..." vs app "Przewoźnik jest wyłączony / ... wysyła to zamówienie
   własnym przewoźnikiem", button "Włącz połączenie" vs "Wybierz przewoźnika").
6. Chosen-by row: mock "regułę wysyłki: Allegro, Paczkomat" (channel + method); app prints only the method label, and the same
   label also feeds the carrier row, so one fixture value cannot satisfy both rows.
7. Shipping notice (`order-notice`, 1.7%): sub-pixel text offset only; the copy and layout match.
8. Mock sim artefact: on a carrier change the mock re-simulates the box (receipt back to "Rejestrowanie"); the fixtures reproduce that.

## Not covered (STATES.md rows for this page not filled)
Document kinds (11), providers (5), receipt link variants (5), KSeF/WZ/mailed/channel/mirror toggles, size-dialog outcomes and
confirm boxes (about 150 of the 252 states): each needs invoice/fiscal fixtures whose shapes differ per kind, and every one would
hit exceptions 1-6 above, so they were not filled once the shared differences were found. Filled: default, notice, label stage x5,
carrier outcome x4, each x operator/admin/viewer.
