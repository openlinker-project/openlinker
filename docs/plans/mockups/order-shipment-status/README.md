# Order and shipment status: design references (#4661)

Reference pictures, texts and badge styles of mockup v8. The app must match them
1:1. The mockup is a model of look and words, not code to copy: there the browser
computes the status, in the app the server does.

- `reference/<state>.<desktop|phone>.<light|dark>.png` - whole screens. Desktop 1440x1000, phone 390x844 with touch. The phone is drawn in the light theme only.
- `reference/popover-orders-NN.png` - the popover of row NN on the orders list, top to bottom.
- `reference/popover-shipments-<number>.png` - the popover of that order's shipment (`-r` is the return).
- `texts.md` - every title, text and button.
- `badge.css` - badge and popover styles.

The sample clock is 2026-12-28 09:40 +01:00.

| State | Screen | Shows |
|---|---|---|
| `statusy` | status sheet | the six badges side by side (no phone picture) |
| `zamowienia` | `/orders` | orders list with every status |
| `filtr` | `/orders?orderStatus=todo` | the list narrowed to "Do wysłania" |
| `przesylki` | `/shipments` | shipments list with every status |
| `wstrzymane` | `/shipments?status=held` | parcels that must not leave |
| `podglad` | `/shipments`, read-only role | no actions, no carrier text |
| `z-do` | order #1058, shipping tab | label ready |
| `z-wyslane` | order #1057 | handed over |
| `z-doreczone` | order #1054 | delivered |
| `z-wstrzymane` | order #1060 | not paid |
| `z-etykieta` | order #1045 | held, has a label |
| `z-problem` | order #1053 | the carrier refused the label |
| `z-klopot` | order #1050 | the carrier reports a delivery problem |
| `z-termin` | order #1052 | past the delivery deadline |
| `z-niepewne` | order #1043 | not known whether the label exists |
| `z-anulowane` | order #1051 | cancelled |

Known differences on purpose: badges on other screens keep their look, although
the mockup restyles them.
