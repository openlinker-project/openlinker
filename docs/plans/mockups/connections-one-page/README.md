# Connections page mockup

Design of record for epic #4667 (one connections page: companies, guide, map, list, wizards, check and repair). It is the built, approved mockup v24: the real app shell and the real platform wizards, on example data. Nothing in it talks to a server.

Live artifact (for iteration only, may change): https://claude.ai/artifact/WAWtcCFcM9U5yZSkeZTHMD. Comparisons and e2e baselines use this repo copy, never the artifact.

Two things differ from the artifact: `<html>` carries `data-state`, and the hint of the state "Jedna firma" describes the way that is drawn once and stays.

## How to open it

Serve the folder over HTTP:

```bash
cd docs/plans/mockups/connections-one-page
python3 -m http.server 8765
# http://localhost:8765/?panel=0&state=sklep#po-zmianie
```

- `state=<id>` picks the screen state; the current one is on `<html data-state="...">`.
- `theme=dark` starts in the dark theme.
- `#po-zmianie` opens the proposal; `#po-co`, `#dzis`, `#przed-po` and `#zmiany` are the explanation views.
- `panel=0` collapses the mockup control panel, for screenshots.
- For the phone layout use an emulated phone (390 px, touch), not only a narrow window.

## States

| `data-state` | Screen |
|---|---|
| `start` | A new company: the guide from the company name to the last step |
| `sklep` | One company, everything works: map and list |
| `awaria` | One company, Allegro asks for a new login |
| `dodaj` | "Dodaj połączenie": all platforms with the filter |
| `kreator` | A platform wizard in the queue, 2 of 5 |
| `firmy` | Several companies: the list, search and "Do poprawy" |
| `firma` | Several companies, one of them open, 17 connections |

## Texts

[TEXTS.md](./TEXTS.md) lists every text in Polish and English.

## Decided after the mockup

The rules behind the map are in [ADR-093](../../../architecture/adrs/093-sales-spaces-own-connections.md): an order goes only to the shop shown for its account. The questions under "Do decyzji" in the mockup are answered there.
