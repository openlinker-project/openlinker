# Slice b1: exceptions (1440 light, threshold 0.5%)

Diff images: `out-b1/bench/<id>__<role>__1440__light/diff.png` (regenerate with
`node run.mjs --page bench --vp 1440 --theme light --role <r> --out out-b1`). Percentages are from the last full run.

| id | roles | diffPct | reason |
|---|---|---|---|
| b1-v2-steps | packer 2.45, operator 2.47, admin ~2.47 | 2.4-2.5 | Release v2 shows an "Idz do G-04 . P1" bin pick card (WMS) above the product name. The app has no release switch and renders no bin card even when the line carries `binCode`. It is a missing feature (the mock itself marks it v2 / needs backend), not a styling gap. |
| b1-sc-kit | packer 0.84, operator 0.85, admin ~0.85 | 0.84 | (1) the mock's buyer-note header carries a time ("Anna W. . 13:52"); the parcel wire has no timestamp for the buyer note, so the app cannot print it. (2) the app's buyer-note card is 6 px taller at the top (caption and "Przeczytalem" button sit lower), which shifts the stage and every row below by 6 px. Not fixed, see below. |
| b1-std-closed, b1-co-doneCheck, b1-co-afterDone-nextMine, b1-co-afterDone-nextFree | operator 1.57, admin ~1.57 (packer passes, 0.25) | 1.57 | Staff closed box: the "Shipping notice" list is the shared `ShippingNoticeList` (also used on the order page). The mock's task column is wider and its connection chip truncates ("Kasa ..."); the app's chip does not shrink, the document row wraps and the two columns split 1:1. Shared with slice o, so not changed here. |
| b1-scan-wrong | all roles | passes (0.15) but content differs | The mock names the scanned product ("Kabel HDMI 2 m") from its own lookup table; the app has no EAN-to-product lookup and prints the code. Needs a backend read. |
| b1-sc-offline | all roles | passes | The mock's offline card says "Bez polaczenia od 14:35 ... Ostatnia zapisana sztuka: ..."; the app prints the current time and no last-saved line. Passes the threshold, listed because the content differs. |

## Deliberate decisions for the lead

- Staff topbar is masked on both sides (catalog `mask`, operator and admin only): the app's environment badge is a ringed pill and the mock's is plain text, which shifts every staff topbar item by the pill's width. Shared app chrome, not the bench.
- The runner now launches Chromium with `--disable-lcd-text` (one line in `run.mjs`): the mock painted LCD-subpixel text and the app's composited layers painted grayscale, which was a 0.3-0.4% noise floor on every entry. Other slices benefit too.
- The mock's demo-only variant links (`.b6-demo-link`) are removed with `display:none` on the mock side (`mockCss`), and the mock panel is only used to click scenario chips (empty-queue kinds).
