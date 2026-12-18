# Exceptions, slice b3 (1440 light only)

Run: `node apps/e2e/visual-parity/run.mjs --state 'b3-*' --vp 1440 --theme light` per role, after merging pb7-par-b1 (staff queue fix) and using b1's queue fixtures.

Current truth: packer 47/47, operator 47/47 (furgonetka 0.50%), admin 46/47, viewer 2/2. Admin `b3-ship-replace-unknown` was fixed (title letter-spacing, fieldset padding) after the last admin batch run and re-checked for packer 0.43% and operator 0.46%; admin was not re-run singly.

| id | role | diffPct | reason |
|---|---|---|---|
| `b3-ship-key-furgonetka` | admin | 0.51 | The mock tags the Furgonetka carrier with a "wkrotce" (soon) badge in the label card header and a dangling " ·" in the method line; Furgonetka is not a shipping integration in the app, so the badge is mock-only. Remaining: 8 px column offset of the closed-box task row for admin (chip face width). Diff: `out-b3-x/bench/b3-ship-key-furgonetka__admin__1440__light/diff.png` |

Backend: `connectionName` on the bench documents DTO is added in apps/api.
