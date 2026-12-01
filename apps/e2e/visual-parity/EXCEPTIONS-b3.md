# Exceptions, slice b3 (1440 light only)

Run: `node apps/e2e/visual-parity/run.mjs --state 'b3-*' --vp 1440 --theme light --out out-b3` (logs: scratchpad /tmp/b3-run5.log).

| id | role | diffPct | reason |
|---|---|---|---|
| all `b3-*` entries | operator, admin | 0.61 - 0.90 (median 0.64) | Staff-only shared chrome, not the shipping/document UI under test: operator top bar ("Wroc do panelu", search), the staff queue column (owner avatars, "x3"/"x8" unit suffix on single-line works, "u innych pakowaczy"), and a 4 px column-width difference of the closed-box task/notice grid. Same cause as slice b1's staff initial screens; fix there, then these drop under 0.5. Diff: `out-b3/bench/b3-base__operator__1440__light/diff.png` |
| `b3-ship-key-furgonetka`, `-dpd-courier`, `-dpd-pickup` | operator, admin | 0.87 - 0.90 | Same as above plus carrier chip text width ("DPD Polska"/"Furgonetka" lead label) in the staff layout. |
| `b3-ship-replace-ok` | operator, admin | 0.79 - 0.80 | Same staff chrome plus the post-replace label image. |
| `b3-ship-replace-sizeUnknown` | all | error | Weight-only flow: click of the "Tylko waga" segment times out on one side; flow selector needs a fix, not run to a verdict. |
| `b3-doc-viewer-reject`, `b3-doc-viewer-ksefRejected` | viewer | error | Mock shows its "No access" card for viewers, the app gives viewers a bench preview (known conflict from STATES.md, decide first). |
| `b3-doc-invoice` (operator, admin), `b3-doc-link` (packer) | | error | `page.goto` / screenshot timeouts while other slices were loading the machine; re-run singly. |
