# Slice b1: exceptions (1440 light, threshold 0.5%)

Regenerate with `node run.mjs --page bench --vp 1440 --theme light --role <r> --out out-b1`. Result: 118 entries
(39 states x packer / operator / admin, plus the viewer deny card), 115 pass, 3 are the accepted exception below.

| id | roles | diffPct | reason |
|---|---|---|---|
| b1-v2-steps | packer 2.43, operator 2.44, admin 2.44 | 2.4 | Release v2 shows a WMS bin pick card above the product name. The app has no release switch and no bin card. Accepted by the lead (Release v2 / WMS out of scope). |

## Decisions in force

- Staff topbar is masked on both sides (catalog `mask`, operator and admin only): the app's environment badge is a ringed pill and the mock's plain text, which shifts the staff topbar items by the pill's width. Shared chrome. Accepted.
- The mock's demo-only variant links (`.b6-demo-link`) are removed with `display:none` on the mock side (`mockCss`). Accepted.
- Chromium runs with `--disable-lcd-text` (one line in `run.mjs`): the mock painted LCD-subpixel text, the app grayscale. Noise, not a difference.
- `b1-flow-done-confirm`: the mock's box rail paints above this dialog's scrim (a stacking slip in the mock), so a flat cover over the rail column is drawn on both sides for that entry.
- Settings sheet is covered for packer, operator and admin; a viewer gets the deny card (`b1-viewer`), not the bench, so there is no viewer settings sheet.
