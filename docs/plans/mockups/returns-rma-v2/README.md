# Returns and complaints (RMA v2) - mockup of record for #4624

This is the UX of record for epic #4624. Implementation tickets cite a state id from the table below, and the e2e pixel-parity spec (`apps/e2e/tests/rma/pixel-parity.spec.ts`) compares each state against the implemented app.

## Open it

Serve this folder over HTTP rather than `file://`: the app shell loads `/openlinker-logo.svg` from the site root.

```bash
cd docs/plans/mockups/returns-rma-v2 && python3 -m http.server 8767
# http://127.0.0.1:8767/index.html?state=receive-item#po-zmianie
```

Views (hash): `#po-co`, `#dzis`, `#po-zmianie` (the clickable proposal), `#przed-po`, `#zmiany`, `#plan`.

Query flags:

| Flag | Effect |
|---|---|
| `state=<id>` | opens that screen state |
| `theme=dark` | dark theme |
| `phone=1` | phone frame (390 px) |
| `marks=0` | hides the numbered change pins |
| `panel=0` | starts with the state panel collapsed |
| `chrome=0` | removes the state panel entirely, which is what pixel comparison uses |

The page root carries `data-mk-state=<id>` while a state is shown.

## States

| State id | Screen |
|---|---|
| `list` | Lista |
| `list-loading` | Lista: wczytywanie |
| `list-empty` | Lista: pusta |
| `list-error` | Lista: błąd |
| `list-selected` | Lista: zaznaczone |
| `create` | Nowy zwrot |
| `rules` | Reguły |
| `report` | Raport powodów |
| `receive-scan` | Przyjęcie: skan |
| `receive-item` | Przyjęcie: zwrot |
| `receive-complaint` | Przyjęcie: reklamacja |
| `receive-exchange` | Przyjęcie: wymiana |
| `receive-qty` | Przyjęcie: 2 sztuki |
| `receive-over` | Przyjęcie: więcej niż zgłoszono |
| `receive-over-done-add` | Nadwyżka: paczka sprawdzona, dopisz |
| `receive-over-done-back` | Nadwyżka: paczka sprawdzona, odeślij |
| `receive-over-done-hold` | Nadwyżka: paczka sprawdzona, do wyjaśnienia |
| `detail-over-hold` | Nadwyżka: decyzja na stronie zwrotu |
| `detail-over-add` | Nadwyżka: dopisana, zwrot 3 szt. |
| `detail-over-back` | Nadwyżka: etykieta do kupującego |
| `detail-over-sent` | Nadwyżka: etykieta gotowa |
| `receive-done` | Przyjęcie: sprawdzona |
| `receive-closed` | Przyjęcie: paczka zamknięta |
| `receive-closed-add` | Nadwyżka: zamknięta, dopisz |
| `receive-closed-back` | Nadwyżka: zamknięta, odeślij |
| `receive-closed-hold` | Nadwyżka: zamknięta, do wyjaśnienia |
| `receive-unknown` | Przyjęcie: paczka bez zwrotu |
| `detail-refund` | Zwrot: rozlicz |
| `detail-company` | Zwrot: kupiła firma |
| `detail-exchange` | Zwrot: wymiana na inny rozmiar |
| `detail-exchange-other` | Zwrot: wymiana na inny produkt |
| `detail-refuse` | Zwrot: odmowa |
| `detail-resolve` | Zwrot: inne rozwiązanie |
| `detail-dispute` | Zwrot: w sporze |
| `detail-done` | Zwrot: zamknięty |
| `complaint` | Reklamacja: decyzja |
| `claim-allegro` | Reklamacja Allegro: czy towar wraca |
| `claim-allegro-decide` | Reklamacja Allegro: decyzja |
| `detail-channel-done` | Kanał zwrócił pieniądze sam |
| `detail-request` | Shopify: zgłoszenie do akceptacji |
| `detail-cancelled` | Erli: zwrot anulowany przez kanał |
| `detail-ps` | PrestaShop: zwrot dodany w OL |

## Rebuilding

`src/` is the mockup source. It renders inside the real app shell, so it builds only from inside `apps/web`:

1. Copy `src/*` to `apps/web/src/_mk_rma-v2/`.
2. Copy `src/vite.mk-rma-v2.config.ts` to `apps/web/`.
3. Run `npx vite build -c vite.mk-rma-v2.config.ts` and copy `app.js` and `web.css` from the output back here.

Do not commit `_mk_rma-v2/` or the vite config under `apps/web`.

Keep this mockup in sync with implementation decisions: a PR that changes a screen either edits `src/` and the bundle, or says in its description why the mockup is still accurate.
