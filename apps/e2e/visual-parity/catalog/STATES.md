# Visual parity: state catalog (to fill)

Enumerated from the mock (`station7.tsx`, `mock-panel.tsx`, built copy `pack-v7/index.html`). Hashes: `#bench`,
`#zamowienie`, `#pakowanie`, `#automatyzacje`, `#automatyzacje-<slug>`, `#dziennik`, `#dziennik-<ruleId>`.
Not app pages, so excluded: `#zmiany` (what changes), `#plan`, `#inspiracje`.

A "state" below is one distinct mock configuration (one-factor-at-a-time from the std default) and the roles
that see it differently. Each is then shot at the viewport/theme matrix (1440 light is the minimum; key states also
768 light, 390 light, 1440 dark). Count = states x roles, before the viewport/theme multiplier.

Mock levers: `?role=` (packer|operator|admin|viewer), `?theme=`, `?lang=`, `?sc=` scenario, `window.__sim({...})`,
localStorage `ol.mock7.company.v2` (company packing rules), `ol.mock7.auto.v2` (rules), `mp:pack-v7:open=false`.
App levers: route + mocked `/v1` fixtures per role (`fixtures/`), clicks, `page.clock` frozen to 14:02.

Done in phase 1 (populated in `catalog/bench.mjs`): bench-idle, bench-open, bench-closed x packer, operator at 1440 light = 6 shots.

## 1. Bench (`#bench` -> `/bench`): 361

Roles: packer, operator, admin (admin adds technical codes); viewer sees the mock's "No access" card (the real app gives viewers
`bench:read` preview: a known conflict, decide before filling).

| Group | States | x roles | Total |
|---|---|---|---|
| Scenario initial screen (13): std, scale, ship, noint, open, steps, kit, change, hold, offline, docs, lock, empty | 13 | 3 | 39 |
| Viewer: mock deny card (the app preview is a separate finding) | 1 | viewer | 1 |
| std flow: closed box, done toast (afterDone stay/nextMine/nextFree), done-confirm "mimo to", doneCheck none, reopen confirm, shelf confirm hold/report, size dialog, settings sheet (x4 roles), queue drawer/rail | 3+15+3+6+3+4+3 = 37 | - | 37 |
| Scan answers: good, two fast, wrong item, over-scan, order-number scan, waybill scan | 6 | 3 | 18 |
| External events (Fire): heldNow, cancelledNow, notYours, elsewhere, gone, collision, shipped, kitShort; link, server, unanswered, loading, error; taken, locked, noneFree, claimFail | 17 | 3 | 51 |
| Hold reasons (8): payment-review, fraud-review, operator, stock-shortfall, address-invalid, awaiting-amendment, awaiting-customer-confirmation, external | 8 | 3 | 24 |
| Shipping sim on a closed box: carrier reject/off/shop/none (4); ship keys inpost-courier/pop, dpd-courier/pickup, furgonetka (5); replace outcomes voided/doubt/sizeUnknown + 8 refusals (11); stage dispatched/inTransit/delivered/cancelled/outside (5); print fail (1) | 26 | 3 | 78 |
| Sales document sim: providers infakt/ksef/subiektGt/subiektNexo (4); doc invoice/link/notPrintable/unknown/reject/blocked/unconfirmed/batch/request/none (10); receipt print/linkWait/linkFail/noLink (4); ksef waiting/rejected (2); wz notReleased (1); mailed (1); viewer variants of reject + ksefRejected (2) | 22 + 2 | 3 (+viewer) | 68 |
| Channel and shop: channel reject/reauth/unsupported (3); mirror off (1); load normal/slow/error (3) | 7 | 3 | 21 |
| Company packing rules effect on bench: labelWhen, doneCheck, afterDone x2, shelf | 4 | 3 | 12 |
| Release v2 (with WMS), "show what needs backend" outlines | 2 | 3 | 6 |
| Empty queue kinds notRouted, omsOff (empty is counted above) | 2 | 3 | 6 |

## 2. Order, tab "Wysyłka i dokumenty" (`#zamowienie` -> order detail): 252

Roles: packer, operator, admin, viewer (viewer and packer see reduced error detail). Order view reads the same Sim state as the bench.

| Group | States | x roles | Total |
|---|---|---|---|
| Default (label ready, receipt issued) | 1 | 4 | 4 |
| Label stage: auto, dispatched, inTransit, delivered, cancelled, outside | 6 | 4 | 24 |
| Carrier outcome: buy, reject, off, shop, none | 5 | 4 | 20 |
| Document kind (11): receipt, invoice, link, notPrintable, reject, blocked, unconfirmed, none, batch, request, unknown | 11 | 4 | 44 |
| Document provider: eparagony, infakt, ksef, subiektGt, subiektNexo | 5 | 4 | 20 |
| Receipt link: link, print, linkWait, linkFail, noLink | 5 | 4 | 20 |
| KSeF accepted/waiting/rejected | 3 | 4 | 12 |
| WZ released/notReleased | 2 | 4 | 8 |
| Mailed yes/no | 2 | 4 | 8 |
| Channel ok/reject/reauth/unsupported | 4 | 4 | 16 |
| Mirror on/off | 2 | 4 | 8 |
| Size dialog (Zmień rozmiar) outcomes: ok, voided, doubt, sizeUnknown, 8 refusals | 12 | 4 | 48 |
| Size dialog open, print failure, confirm boxes (mark handed over, 2 others) | 5 | 4 | 20 |

## 3. Packing rules (`#pakowanie` -> Settings -> Packing rules): 26

| Group | States | x roles | Total |
|---|---|---|---|
| Company rules: default + labelWhen, doneCheck, afterDone (2), shelf one-factor | 6 | admin (editable), operator, viewer (read-only) | 18 |
| Packer: "No access" card | 1 | packer | 1 |
| Automations summary block, scene normal/empty/noRuns/partial/noRecord/loading/error | 7 | admin | 7 |

## 4. Automations (`#automatyzacje*`, `#dziennik*`): 105

Roles: admin (edit), operator (read-only); packer and viewer see "No access".

| Group | States | x roles | Total |
|---|---|---|---|
| Index scenes normal, empty, noRuns, partial, noRecord, loading, error | 7 | 2 | 14 |
| Index denied | 1 | packer, viewer | 2 |
| Trigger pages (10): nowe-zamowienie, wstrzymanie, zdjecie-wstrzymania, utknelo, termin-nadania, spakowane, wyslane, dokument, zwrot, zwrot-obsluzony, brak-na-stanie (11 slugs incl. the "does not happen yet" ones, counted 10 + 1 soon variant) | 10 | 2 | 20 |
| Composer, new rule per trigger | 10 | admin | 10 |
| Composer, edit each sample rule r1..r7 | 7 | admin | 7 |
| Composer variants: step kinds (6), condition fields (4), money acknowledgement, label-ready toggle, hours (clock triggers) | 13 | admin | 13 |
| Dry run: per sample rule (7) + outcomes ok/failed/noop/blocked (4) | 11 | admin | 11 |
| Run log: all (x2 roles), per rule (7), outcome filters (4), attention/handled/retry (3), scenes empty/loading/error/noRecord/partial (5 x 2 roles) | 1+7+4+3+5 | 2 roles where noted | 26 |
| Rule history expanded in a group | 1 | 2 | 2 |

## Totals

Bench 361 + Order 252 + Packing 26 + Automations 105 = **744 state x role entries** at one viewport/theme.
At the full matrix (3 viewports x 2 themes) that is 4 464 pairs; the minimum set (1440 light only) is 744, and the
recommended set is 744 + the key states at the other viewports and dark (about 1 500).
