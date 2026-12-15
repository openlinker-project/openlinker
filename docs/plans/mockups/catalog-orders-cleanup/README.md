# Catalog and orders clean-up mockup

Design of record for epic #4556 (products list, bundles list, product page, orders list, Help page). It is the built, approved mockup: the real app shell and the real pages, with the proposed changes applied, on fixture data for a small coffee shop. Nothing in it talks to a server.

Live artifact (for iteration only, may change): https://claude.ai/artifact/GhLsXHCepoaE6RuAWr4DLT. Comparisons and e2e baselines use this repo copy, never the artifact.

## How to open it

Serve the folder over HTTP (the bundle loads the logo by relative path, so `file://` is not enough; the IBM Plex fonts are not committed, so the page uses the system font stack):

```bash
cd docs/plans/mockups/catalog-orders-cleanup
python3 -m http.server 8765
# http://localhost:8765/?panel=0&state=produkty&variant=po#po-zmianie
```

- `state=<id>` picks the screen state (list below).
- `variant=po` is the proposal; `variant=dzis` is the same screen on main at the time of the mockup.
- `#po-zmianie` opens the proposal view; `#po-co`, `#dzis`, `#przed-po` and `#zmiany` are the explanation views.
- `panel=0` collapses the mockup control panel, for screenshots.

`shots/after-*.png` are the approved proposal screenshots at 1600x1000, taken from this bundle.

## States

| `state` | Screen |
|---|---|
| `produkty` | Products list |
| `produkty-filtry` | Products list, Filters panel open |
| `produkty-kolumny` | Products list, Columns panel with the suggested layout |
| `produkty-uklad` | Products list, a custom column layout |
| `produkty-podglad` | Products list, product peek open |
| `zestawy` | Bundles list |
| `zestawy-pusto` | Bundles list, no bundles |
| `produkt` | Product page, product in no bundle |
| `produkt-zestaw` | Product page, bundle component with a purchase price (margin) |
| `produkt-oferty` | Product page, offers list expanded with search |
| `zamowienia` | Orders list |
| `zamowienia-widoki` | Orders list, Views menu open |
| `zamowienia-filtry` | Orders list, Filters panel (stage, source, dispatch deadline, gifts) |
| `zamowienia-kolumny` | Orders list, custom column layout, panel open |
| `zamowienia-status` | Orders list, status details open |
| `pomoc` | Help page |
| `pomoc-z-zamowien` | Help page opened from the orders list |

## Decisions taken after the mockup

The shipped UI follows these, where they differ from the mockup:

- No "Dodaj zdjęcia" (add photos) button on the product page: photos come from the master shop.
- The free column layout is stored per person, not as part of a saved view.
- The SANDBOX badge is removed everywhere, not only on the connection pill.
- Help sits in the Platforma menu group.
- Promotions keeps its status tabs.
