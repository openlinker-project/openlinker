# Exceptions, slice b3 (1440 light only)

Run: `node apps/e2e/visual-parity/run.mjs --state 'b3-*' --vp 1440 --theme light --out out-b3`.

Current truth:

- packer: all 47 states pass; viewer: both entries pass (0.02%).
- Change-size dialog entries (`b3-ship-replace-*`, all roles): the dialog metrics now match the mock (computed styles compared side by side); sizeUnknown and the refusals pass for every role (0.11 - 0.42%). The dim overlay hides the staff queue there.
- operator and admin, every other `b3-*` entry: 0.61 - 1.1%, all from the shared staff queue and header, not from the shipping or document UI. Owner avatars, the "x3"/"x8" unit suffix, the "u innych pakowaczy" group and a 4 px task/notice grid offset. Owned and being fixed in slice b1; re-run staff after that merge.

| id | role | diffPct | reason |
|---|---|---|---|
| `b3-*` (except `b3-ship-replace-*`) | operator, admin | 0.61 - 1.1 | Staff queue and header residue above. Diff: `out-b3/bench/b3-base__operator__1440__light/diff.png` |

Backend: `connectionName` on the bench documents DTO is added (apps/api); the fixtures send it.
