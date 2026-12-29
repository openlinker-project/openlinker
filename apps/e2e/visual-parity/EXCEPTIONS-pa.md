# Slice pa (packing rules + automations): exceptions (1440 light, threshold 0.5%)

Diff images: `out-pa/packing/<id>__<role>__1440__light/diff.png` and `out-pa-b/automations/...` (regenerate with
`node run.mjs --page packing|automations --out out-pa --app-port 5405 --mock-port 5505`; `--match '<regex>'` selects by id).
Both sides are clipped to the innermost `<main>` (or `[role=dialog]` for the composer) and the page padding/width is normalised
by the entry `css`: the app wraps every page in the staff shell (sidebar, topbar, dashboard glow) that the mock does not draw.

## App fixes made (commit "fix(web): packing rules page ...", and the automations css)
Packing rules: grid gap 28px + back-link height/arrow icon, the read-only note is the mock's filled note, the locker size / weight / box fields share one row, the size select uses the mock's `b7-select` look.
Automations: trigger description for "order put on hold" (copy), run-log outcome filter is the mock's white pill on a grey track (`auto-hseg`), back link height.

## Final run (1440 light, merged runner at 3438a54a5): 135 entries, 78 at or under 0.5%, 57 over

All 57 are accepted exceptions or justified below. App fixes in round 2: dry-run order date without the year, page-header
spacing (the mode label was an inline-flex line box), quiet empty-state button, blocked-run spacing, "Zdarzenia" heading colour,
compact rule history has no retry/handled controls (as in the mock), the automation confirm dialogs restyled to the mock
(icon tile, bold statement, 3-point "handled" list, flat footer; arming a money rule is no longer a danger button),
run-log filter pill height. Trigger pages and run-log lists now pass (0.0-0.3%); rule history 0.2-0.4%.

| id | roles | diffPct | reason |
|---|---|---|---|
| pa-pack-default, -doneCheck, -afterDone-*, -shelf | viewer | 4.4 | Real viewer has no `automations:read` (accepted by the lead). |
| pa-pack-denied, pa-auto-index-denied | packer | 0.69 | Route guard redirects a packer to /bench (accepted). |
| pa-pack-summary-loading, -error | admin | 5.0 / 2.0 | The mock draws no loading/error state for that block (accepted). |
| pa-log-scene-empty/-noRecord/-loading/-error | admin, operator | 12-67 | Mock artefacts of its scene switch (accepted). |
| pa-cmp-*, pa-dry-* (35 entries) | admin | 1.6-4.6 | Composer is the shared SidePanel and the money chip is the warning icon + popover (user decisions, accepted). Body layout is aligned; the dry-run order date now matches. |
| pa-confirm-delete / -money / -handled | admin | 0.8-0.9 | Sub-pixel button edge and card shadow of the shared Dialog; text, sizes and heights equal. Not chased further. |
| pa-auto-index-empty | admin, operator | 2.5-2.7 | The 24 px is the aside "What the system can do now": the mock puts "spends money" as a text line under two actions (2 x ~12 px), the app shows the warning icon inline (the user's money-chip decision). In the normal scene the main column is taller than the aside, so it does not show there. |
| pa-auto-index-normal (0.46%), pa-auto-trigger-spakowane operator | | <0.5 | pass; 1-3 px height only. |

## Previously not covered, now driven
Rule history expanded (pa-history-open, admin + operator), delete confirm, money-rule switch-on confirm, "handled it myself" confirm,
viewer trigger page and run log (deny card, pass). The retry action has no confirm in the mock (it acts directly), so there is nothing to compare; packer trigger/log pages are the same /bench redirect as above.
