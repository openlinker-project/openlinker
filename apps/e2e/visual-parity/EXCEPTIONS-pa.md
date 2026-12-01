# Slice pa (packing rules + automations): exceptions (1440 light, threshold 0.5%)

Diff images: `out-pa/packing/<id>__<role>__1440__light/diff.png` and `out-pa-b/automations/...` (regenerate with
`node run.mjs --page packing|automations --out out-pa --app-port 5405 --mock-port 5505`; `--match '<regex>'` selects by id).
Both sides are clipped to the innermost `<main>` (or `[role=dialog]` for the composer) and the page padding/width is normalised
by the entry `css`: the app wraps every page in the staff shell (sidebar, topbar, dashboard glow) that the mock does not draw.

## App fixes made (commit "fix(web): packing rules page ...", and the automations css)
Packing rules: grid gap 28px + back-link height/arrow icon, the read-only note is the mock's filled note, the locker size / weight / box fields share one row, the size select uses the mock's `b7-select` look.
Automations: trigger description for "order put on hold" (copy), run-log outcome filter is the mock's white pill on a grey track (`auto-hseg`), back link height.

## Exceptions

| id | roles | diffPct | reason |
|---|---|---|---|
| pa-pack-default, -doneCheck, -afterDone-*, -shelf | viewer | 4.4 | The real viewer role has no `automations:read`, so the "After packing" block says "Automations are seen by admins and operators" where the mock lists the rule. A fact about main (permissions) beats the mock; not changed. |
| pa-pack-denied, pa-auto-index-denied | packer | 0.69 | Not a real diff: a packer is redirected by the route guard to /bench (ADR-071), so the app never renders the "No access" card the mock draws. The 0.69% is the bench shell vs the card. |
| pa-pack-summary-loading, -error | admin | 5.0 / 2.0 | The mock has no loading or error state for the "After packing" block (its panel scene chips only act on the automations pages); the app shows its own skeleton / error note. Mock-only gap. |
| pa-auto-index-empty | admin, operator | 2.7 / 2.5 | 24 px: the mock keeps listing the run log's "4 runs stopped" banner and its own spacing in the empty scene; the app shows the banner too (fixture) but the suggestion card block is 24 px shorter in the mock-less header spacing. Under review by the lead, no code change. |
| pa-auto-trigger-* (11 pages) | admin 0.6-1.3, operator 0.5-0.55 | <1.4 | 2-3 px: the app's page header is 2.5 px taller (inherited line-height 24px on the mode label / description vs the mock's) and the mock paints the back link as an underlined grey anchor while the app uses the shared dark back link. Content, copy and order otherwise identical. |
| pa-log-all, -scene-partial, -rule-r1, -outcome-blocked | admin, operator | 0.5-1.3 | 6 px shorter: filter row height (app 33.9 px pill vs mock 35.5) and the mock's date inputs; the rows themselves match. |
| pa-log-scene-empty, -noRecord | admin, operator | 12.5 / 16.9 | Mock artefact: in these scenes the mock keeps its sample run list internally, so it still draws the pager ("Back / Next") under an empty list; the app correctly draws none. |
| pa-log-scene-loading, -error | admin, operator | 35.7 / 67 | Mock artefact: the mock's loading and error scenes pre-empt the whole automations view including the log (it draws the INDEX skeleton / error). The app draws the log's own states. |
| pa-cmp-*, pa-dry-* (composer, dry run) | admin | 1.6-2.8 | The composer is the shared SidePanel by the user's decision (the mock draws a centred modal): the dialog surface is white where the mock's is grey, so the step card and header have different fills; the "spends money" chip is the warning icon with a popover (user decision); the date inputs are masked (the mock's default "applies from" is a constant 27 Nov, the app's is today); the dry-run order option reads "27 lis 2026, 13:32" in the app and "27 lis, 13:32" in the mock; the step badges in the dry-run table have a pill fill in the app. Body layout is pixel-aligned. |

## Not covered (stated, not hidden)
- Rule history expanded in a group (2), rule delete / money confirmation dialogs, the "retry / handled" confirm: not driven.
- Automations pages for packer/viewer roles other than the index deny card.
