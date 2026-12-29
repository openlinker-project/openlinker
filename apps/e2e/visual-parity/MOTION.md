# Motion inventory: pack bench redesign, mock vs app

Source of truth: `apps/web/src/_pack_redesign/pack-v7.css` and `station7.tsx` (read-only). App: `apps/web/src/index.css`,
`features/packing-rules/packing-rules.css`, and the TSX that drives motion. Generated from the CSS by comparing every
`animation*` / `transition*` declaration in the mock with the app rule on the mapped class (`b6-x`/`b7-x` -> `bench-x`,
`b8-x` -> `auto-x`, packing rules -> `packing-*`), with keyframes compared by BODY, not by name. The frame-level proof is
`motion.mjs` (see "Frame capture" below).

Statuses: **match** (same value on the mapped selector), **match (equivalent)** (same motion, different spelling),
**fixed** (the app differed, changed in this branch), **missing->added** (the app had nothing), **user-override**
(decided differently on purpose, do not revert), **left (shared primitive)** (needs a change to a primitive used app-wide, not done here),
**n/a** (mock CSS for a class station7.tsx never renders, or a mock-only simulation).

## Counts (CSS rules)

- match: 88
- match (equivalent): 8
- n/a (dead mock css): 9
- fixed: 19
- user-override: 7
- missing->added: 29
- left (shared primitive): 5
- total distinct mock motion declarations: 165

User overrides, kept: the empty-carton flaps hinge open (SMIL, no whole-box rotate; tape starts after them), the unit tiles'
next-state ring, and every real modal dims the top bar (static, no motion rule involved).

## CSS-driven motion

| mock rule | motion | status | app rule / note |
|---|---|---|---|
| `.b6-btn` | transition: background 160ms cubic-bezier(0.2,0,0,1),box-shadow 160ms cubic-bezier(0.2,0,0,1) | match | .bench-btn |
| `.b6-copy svg` | transition: opacity 120ms | match | .bench-copy svg |
| `.b6-conn--off .b6-dot` | animation: @b6-pulse 1.4s ease-in-out infinite | match (equivalent) | same timing; app keyframe lists only the 50% stop (implicit endpoints are the base value) |
| `.b6-body` | transition: grid-template-columns 240ms cubic-bezier(0.2,0,0,1) | n/a (dead mock css) | class not rendered by station7.tsx |
| `.is-blocked .b7-float,.is-blocked .b7-inline-box` | transition: opacity 240ms | match | .is-blocked .bench-float,.is-blocked .bench-inline-box |
| `.b6-stage` | animation: @b6-rise 320ms cubic-bezier(0.16,1,0.3,1) | fixed | stage rise removed inside the measure (.bench-measure .bench-stage:not(.bench-skel) { animation: none }) |
| `.b6-sign b` | animation: @b6-flip 260ms cubic-bezier(0.2,0,0,1) | match | .bench-sign b |
| `.b6-tiles__row i` | transition: all 220ms cubic-bezier(0.2,0,0,1) | user-override | unit tiles carry the next-state ring (b99ae6884); press/breathe keyframes kept |
| `.b6-tiles__row i.on` | animation: @b6-press 220ms cubic-bezier(0.2,0,0,1) | user-override | unit tiles carry the next-state ring (b99ae6884); press/breathe keyframes kept |
| `.b6-tiles__row i.wait` | animation: @b6-breathe 900ms ease-in-out infinite | user-override | unit tiles carry the next-state ring (b99ae6884); press/breathe keyframes kept |
| `.b6-answer` | animation: @b6-in 160ms cubic-bezier(0.2,0,0,1) | match | .bench-answer |
| `.b6-answer--ok` | animation: @b6-in 160ms cubic-bezier(0.2,0,0,1),@b6-flash-ok 900ms 120ms ease-out both | match | .bench-answer--ok |
| `.b6-answer--err` | animation: @b6-in 160ms cubic-bezier(0.2,0,0,1),@b6-flash-err 1400ms 120ms ease-out both,@b6-nudge 22 | match | .bench-answer--err |
| `.b6-answer--warn` | animation: @b6-in 160ms cubic-bezier(0.2,0,0,1),@b6-flash-warn 1200ms 120ms ease-out both | match | .bench-answer--warn |
| `.b6-answer--wait .b6-answer__ic svg` | animation: @b6-spin 1.2s linear infinite | match | .bench-answer--wait .bench-answer__ic svg |
| `.b6-scan--ready .b6-scan__idle .b6-dot` | animation: @b6-pulse 2.4s ease-in-out infinite | match (equivalent) | same timing; app keyframe lists only the 50% stop (implicit endpoints are the base value) |
| `.b6-tape code:first-child` | animation: @b6-in 200ms cubic-bezier(0.2,0,0,1) | match | .bench-tape code:first-child |
| `.b6-carton__flap` | animation: @b6-flap 420ms 80ms cubic-bezier(0.2,0,0,1)both | user-override | flaps hinge open (SMIL path morph, 520 ms, begin 80/200 ms), no whole-box rotate |
| `.b6-carton__flap--r` | animation-delay: 160ms | user-override | flaps hinge open (SMIL path morph, 520 ms, begin 80/200 ms), no whole-box rotate |
| `.b6-carton__tape` | animation: @b6-tape 260ms 520ms ease-out forwards | user-override | tape starts 640 ms (mock 520 ms) so it follows the longer hinge |
| `.b6-slip` | animation: @b6-slip 420ms 380ms cubic-bezier(0.16,1,0.3,1)both | match | .bench-slip |
| `.b6-progress i` | transition: background 240ms cubic-bezier(0.2,0,0,1) | match | .bench-box-progress i |
| `.b6-line__c` | transition: opacity 120ms | match | .bench-line__c |
| `.b6-tally i.last` | animation: @b6-press 400ms cubic-bezier(0.2,0,0,1) | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b6-sheet` | animation: @b6-sheet 280ms cubic-bezier(0.16,1,0.3,1) | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b6-cam__frame::after` | animation: @b6-scanline 1.6s ease-in-out infinite | match | .bench-camera__frame::after (bench-camera-scanline 1.6 s) |
| `.b7-root *,.b7-root *::before,.b7-root *::after` | animation-duration: 1ms | match (equivalent) | app: each animated rule is switched off under prefers-reduced-motion (animation: none), same end state as the 1 ms rule |
| `.b7-root *,.b7-root *::before,.b7-root *::after` | animation-iteration-count: 1 | match (equivalent) | app: each animated rule is switched off under prefers-reduced-motion (animation: none), same end state as the 1 ms rule |
| `.b7-root *,.b7-root *::before,.b7-root *::after` | transition-duration: 1ms | match (equivalent) | app: each animated rule is switched off under prefers-reduced-motion (animation: none), same end state as the 1 ms rule |
| `.b7-drawer` | animation: @b7-drawer 280ms cubic-bezier(0.16,1,0.3,1) | match | .bench-drawer |
| `.b7-drawer--sheet` | animation: @b6-sheet 280ms cubic-bezier(0.16,1,0.3,1) | match | .bench-drawer--sheet |
| `.b7-toggle__sw` | transition: background 160ms | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b7-toggle__sw::after` | transition: transform 160ms cubic-bezier(0.2,0,0,1) | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b7-leave` | animation: @b6-in 160ms cubic-bezier(0.2,0,0,1) | match | .bench-leave (bench-in 160 ms) |
| `.connection-chip__face` | transition: border-color 120mscubic-bezier(0.16,1,0.3,1),background-color 120mscubic-bezier(0.16,1,0.3 | match | .connection-chip__face |
| `.connection-chip__dot` | transition: box-shadow var(--duration-normal)cubic-bezier(0.16,1,0.3,1),transform 120mscubic-bezier(0. | match | .connection-chip__dot |
| `.connection-chip__reveal` | transition: clip-path 120msvar(--ease-standard),background-color 120mscubic-bezier(0.16,1,0.3,1) | match | .connection-chip__reveal |
| `.connection-chip__name` | transition: opacity 120mscubic-bezier(0.16,1,0.3,1),transform 120mscubic-bezier(0.16,1,0.3,1) | match | .connection-chip__name |
| `.connection-chip__chevron` | transition: opacity 120mscubic-bezier(0.16,1,0.3,1),transform 120mscubic-bezier(0.16,1,0.3,1) | match | .connection-chip__name |
| `.connection-chip--link` | transition: transform 120mscubic-bezier(0.16,1,0.3,1) | match | .filter-toggle__chev |
| `.connection-chip--link:hover .connection-chip__reveal,.connection-chip` | transition: clip-path var(--duration-slow)cubic-bezier(0.16,1,0.3,1),background-color 120mscubic-bezie | match | .connection-chip--link:hover .connection-chip__reveal,.connection-chip--link:focus-visible |
| `.connection-chip--link:hover .connection-chip__name,.connection-chip--` | transition: opacity var(--duration-normal)cubic-bezier(0.16,1,0.3,1)60ms,transform var(--duration-slow | match | .connection-chip--link:hover .connection-chip__name,.connection-chip--link:focus-visible . |
| `.connection-chip--link:hover .connection-chip__chevron,.connection-chi` | transition: opacity var(--duration-normal)cubic-bezier(0.16,1,0.3,1)120ms,transform var(--duration-slo | match | .connection-chip--link:hover .connection-chip__chevron,.connection-chip--link:focus-visibl |
| `.connection-chip--link:active` | transition-duration: 60ms | match | .connection-chip--link:active |
| `.b7-count__bar i` | transition: width 240ms cubic-bezier(0.2,0,0,1) | match | .bench-count__bar i |
| `.b7-spin` | animation: @b6-spin 800ms linear infinite | match | .bench-spin |
| `.b7-slip--wait` | animation: none | match | .bench-slip--wait |
| `.b7-slip__skel` | animation: @b6-breathe 1s ease-in-out infinite | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b7-glow__lean` | transition: transform 1600ms cubic-bezier(0.22,1,0.36,1) | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-glow__orb` | animation: @b7-breathe 14s ease-in-out 2 alternate | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-glow__orb` | transition: opacity 900ms ease | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-glow__orb--b` | animation-duration: 18s | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-glow__orb--b` | animation-delay: 3s | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-glow__orb` | animation: none | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-glow__lean` | transition: none | fixed | shared DashboardGlow: orb breathe identical (14 s x2 / 18 s, 3 s delay); the bench lean now uses the mock 1.6 s cubic-bezier(0.22,1,0.36,1) instead of a spring |
| `.b7-root button.b7-qmore` | transition: opacity 120ms | match | button.bench-qmore (120 ms, then 160 ms + background) |
| `.b7-qgroup--btn svg` | transition: transform 160ms | match | .bench-qgroup--btn svg |
| `.b7-body` | transition: grid-template-columns 300ms cubic-bezier(0.22,1,0.36,1) | match | .bench-columns (300 ms, none under reduced motion) |
| `.b7-swap` | animation: @b7-swap-in 220ms 90ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-swap--rail` | animation-delay: 60ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-rail__it .b6-plinth` | transition: transform 160ms cubic-bezier(0.22,1,0.36,1) | match | .bench-rail-col__it .bench-qr__plinth |
| `.b7-body` | transition: none | match | .bench-columns (300 ms, none under reduced motion) |
| `.b7-swap` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-vtitem` | view-transition-name: var(--vtn) | match | bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes |
| `.b7-center .b6-now__info` | view-transition-name: stage-info | match | .bench-center .bench-now__info (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `.b7-measure__body` | view-transition-name: center | match | bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes |
| `.b7-float--right` | view-transition-name: boxcol | match | .bench-float--right (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `.b7-qr__bar` | view-transition-name: q-open | match | .bench-qr__bar (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `::view-transition-old(root),::view-transition-new(root)` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `::view-transition-group(*)` | animation-duration: 460ms | match | ::view-transition-group(*) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `::view-transition-group(*)` | animation-timing-function: cubic-bezier(0.22,1,0.36,1) | match | ::view-transition-group(*) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-old(center),html[data-vt='item']` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-group(center),html[data-vt='item` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-old(*):only-child` | animation: @b7-vt-sink 300ms cubic-bezier(0.55,0,1,0.45)both | match | html[data-vt='item']::view-transition-old(*):only-child (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-new(*):only-child` | animation: @b7-vt-pop 360ms 120ms cubic-bezier(0.22,1,0.36,1)both | match | html[data-vt='item']::view-transition-new(*):only-child (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-old(stage-info)` | animation: @b7-vt-roll-out 200ms cubic-bezier(0.55,0,1,0.45)both | match | html[data-vt='item']::view-transition-old(stage-info) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-new(stage-info)` | animation: @b7-vt-roll-in 380ms 140ms cubic-bezier(0.22,1,0.36,1)both | match | html[data-vt='item']::view-transition-new(stage-info) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='item']::view-transition-group(stage-info)` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='parcel'] .b7-vtitem,html[data-vt='parcel'] .b7-center .b` | view-transition-name: none | match | bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes |
| `html[data-vt='parcel']::view-transition-group(center)` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='parcel']::view-transition-old(center)` | animation: @b7-vt-leave 220ms cubic-bezier(0.55,0,1,0.45)both | match | html[data-vt='parcel']::view-transition-old(center) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='parcel']::view-transition-new(center)` | animation: @b7-vt-wipe 520ms 80ms cubic-bezier(0.22,1,0.36,1)both | match | html[data-vt='parcel']::view-transition-new(center) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='parcel']::view-transition-group(boxcol)` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='parcel']::view-transition-old(boxcol)` | animation: @b7-vt-fade 160ms ease-in both | match | html[data-vt='parcel']::view-transition-old(boxcol) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `html[data-vt='parcel']::view-transition-new(boxcol)` | animation: @b7-vt-fill 560ms 200ms cubic-bezier(0.22,1,0.36,1)both | match | html[data-vt='parcel']::view-transition-new(boxcol) (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `::view-transition-group(*),::view-transition-old(*),::view-transition-` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `.b7-pf__pop` | animation: @b7-swap-in 160ms cubic-bezier(0.22,1,0.36,1)both | match | .bench-pf__pop |
| `.b7-qr` | transition: background-color 160ms ease,box-shadow 160ms ease,opacity 160ms ease | match | .bench-qr |
| `.b7-qr__open` | animation: @b7-swap-in 220ms cubic-bezier(0.22,1,0.36,1)both | match | .bench-qr__open |
| `.b7-qr__bar` | transition: top 200ms ease,bottom 200ms ease | match | .bench-qr__bar (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `.b7-root button.b7-qmore` | transition: opacity 160ms ease,background-color 160ms ease | match | button.bench-qmore (120 ms, then 160 ms + background) |
| `.b7-qr,.b7-root button.b7-qmore` | transition: none | match | button.bench-qmore (120 ms, then 160 ms + background) |
| `.b7-qr__open` | animation: none | match | .bench-qr__open |
| `.b7-sw.is-out` | animation: @b7-sw-out 200ms cubic-bezier(0.55,0,1,0.45)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw.is-skel` | animation: @b7-sw-in 320ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw.is-in > *` | animation: @b7-sw-in 460ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw.is-in >:nth-child(2)` | animation-delay: 60ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw.is-in >:nth-child(3)` | animation-delay: 120ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw.is-in >:nth-child(4)` | animation-delay: 180ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-out` | animation-delay: 40ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-skel` | animation-delay: 80ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in > *` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-line` | animation: @b7-sw-in 420ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-line:nth-child(2)` | animation-delay: 40ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-line:nth-child(3)` | animation-delay: 80ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-line:nth-child(4)` | animation-delay: 120ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-line:nth-child(n+5)` | animation-delay: 160ms | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-sys` | animation: @b7-sw-in 460ms 200ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sk::after` | animation: @b7-shimmer 1100ms ease-in-out infinite | match | .auto-sk::after |
| `.b7-skel__row .b7-sk::after` | animation-delay: calc(var(--i)* 90ms) | match | .bench-skel__row .bench-sk::after |
| `.b7-sw.is-out,.b7-sw.is-skel,.b7-sw.is-in > *,.b7-sw--box.is-in .b6-li` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sk::after` | animation: none | match | .auto-sk::after |
| `.b7-sw--box.is-out,.b7-sw--box.is-skel` | animation-name: @b7-sw-out-box | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-skel` | animation-name: @b7-sw-in-box | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-qinfo` | transition: background-color 160ms ease | match | .bench-qinfo |
| `.b7-docs-in` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-docs-in >:not(h3)` | animation: @b7-sw-in 380ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-skel__li .b7-sk::after` | animation-delay: calc(var(--i)* 90ms) | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-measure__body > .b6-stage` | animation: none | fixed | stage rise removed inside the measure (.bench-measure .bench-stage:not(.bench-skel) { animation: none }) |
| `.b7-badge.is-pulse i` | animation: @b7-bpulse 1.6s ease-in-out infinite | match (equivalent) | same timing; app keyframe lists only the 50% stop (implicit endpoints are the base value) |
| `.b7-pdetails summary svg` | transition: transform 180ms cubic-bezier(0.22,1,0.36,1) | match | .provider-details summary svg (180 ms expo) |
| `.b7-badge.is-pulse i` | animation: none | match (equivalent) | same timing; app keyframe lists only the 50% stop (implicit endpoints are the base value) |
| `.b6-scan--ready .b7-scanst .b6-dot` | animation: @b6-pulse 2.4s ease-in-out infinite | match (equivalent) | same timing; app keyframe lists only the 50% stop (implicit endpoints are the base value) |
| `.b7-codebox` | transition: box-shadow 140ms ease,background-color 140ms ease | match | .bench-codebox |
| `.b7-plabel img` | transition: transform 160ms ease | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b7-labslot .b7-labimg` | animation: @b7-labin 260ms cubic-bezier(0.22,1,0.36,1)both | match | .bench-labslot .bench-labimg |
| `.b7-labsk i` | animation: @b6-breathe 1.2s ease-in-out infinite | match | .bench-labsk i |
| `.b7-labslot .b7-labimg,.b7-labsk i` | animation: none | match | .bench-labslot .bench-labimg,.bench-labsk i |
| `.b7-rules__savedin` | animation: @b7-saved 1.6s ease both | fixed | b7-saved keyframes: bench-saved now 0%/15% like the mock (was a 3 px linear fade) |
| `.b7-opt` | transition: border-color 160ms ease,box-shadow 160ms ease,background-color 160ms ease | match | .packing-opt |
| `.b7-opt__mark` | transition: box-shadow 180ms cubic-bezier(0.22,1,0.36,1) | match | .packing-opt__mark |
| `.b7-flow__t` | animation: @b7-flowflash 900ms ease both | fixed | b7-saved keyframes: bench-saved now 0%/15% like the mock (was a 3 px linear fade) |
| `.b7-modehint` | animation: @b7-saved 1.2s ease both | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b7-flow__t,.b7-rules__savedin,.b7-modehint` | animation: none | n/a (dead mock css) | class never rendered by station7.tsx |
| `.b7-closeask .b6-carton__tape` | animation: none | user-override | tape starts 640 ms (mock 520 ms) so it follows the longer hinge |
| `.b7-toast` | animation: @b7-toastin 260ms cubic-bezier(0.22,1,0.36,1)both | fixed | toast variant "bench" (bottom centre ink pill, toast-in-bench 260 ms) |
| `.b7-toast` | animation: none | fixed | toast variant "bench" (bottom centre ink pill, toast-in-bench 260 ms) |
| `.b8-attn` | transition: transform 140ms ease | match | .auto-attn |
| `.b8-rule` | transition: border-color 160ms ease,opacity 160ms ease | match | .auto-rule |
| `.b8-rule__main` | transition: opacity 160ms ease | match | .auto-rule__main |
| `.b8-switch` | transition: background-color 180ms ease | fixed | automation switch uses 180 ms background / 200 ms expo knob; settings switch already matched |
| `.b8-switch span` | transition: transform 200ms cubic-bezier(0.22,1,0.36,1) | fixed | automation switch uses 180 ms background / 200 ms expo knob; settings switch already matched |
| `.b8-others li` | transition: border-color 140ms ease | match | .auto-others li |
| `.b8-composer` | animation: @b8-sheet 280ms cubic-bezier(0.22,1,0.36,1)both | left (shared primitive) | composer is a SidePanel (user decision 160070022): framer tween 0.36 s from the right edge vs mock 280 ms / 28 px |
| `.b8-dry__res` | animation: @b7-saved 600ms ease both | fixed | b7-saved keyframes: bench-saved now 0%/15% like the mock (was a 3 px linear fade) |
| `.b8-composer,.b8-dry__res,.b8-switch span` | animation: none | left (shared primitive) | composer is a SidePanel (user decision 160070022): framer tween 0.36 s from the right edge vs mock 280 ms / 28 px |
| `.b8-composer,.b8-dry__res,.b8-switch span` | transition: none | left (shared primitive) | composer is a SidePanel (user decision 160070022): framer tween 0.36 s from the right edge vs mock 280 ms / 28 px |
| `.b8-confirm` | animation: @b8-pop 200ms cubic-bezier(0.22,1,0.36,1)both | left (shared primitive) | confirm is the shared ConfirmDialog (Radix), not a bespoke b8-pop |
| `.b8-confirm` | animation: none | left (shared primitive) | confirm is the shared ConfirmDialog (Radix), not a bespoke b8-pop |
| `.b7-measure > .b6-order` | view-transition-name: order-line | match | bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes |
| `::view-transition-old(order-line),::view-transition-new(order-line)` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `::view-transition-group(order-line)` | animation: none | match | .button__spinner (bench-view-transition.ts + index.css "Bench motion" block; the item flight names source and target separately (app), same keyframes) |
| `.b7-sw--box.is-out,.b7-sw--box.is-skel` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-out .b6-line,.b7-sw--box.is-out .b6-progress,.b7-sw--bo` | animation: @b7-vt-fade 180ms ease both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-sys` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-in .b6-sys >:not(h3)` | animation: @b7-sw-in 460ms 200ms cubic-bezier(0.22,1,0.36,1)both | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-sw--box.is-out *,.b7-sw--box.is-in .b6-sys > *` | animation: none | missing->added | parcel switch sequence: useParcelSwap (bench-page.tsx) + index.css "Parcel switch"; bench-sw-in/out/dim-out keyframes were missing (docs card referenced an undefined bench-sw-in) |
| `.b7-root button.b9-mode` | transition: border-color 160ms ease,box-shadow 160ms ease,background-color 160ms ease | match | button.bench-set__mode / __auto |
| `.b7-root button.b9-mode[aria-checked='true'] .b9-pic-printer i` | animation: @b9-feed 1.6s ease-in-out 1 | match | button.bench-set__mode[aria-checked] .bench-pic-printer i (bench-feed) |
| `.b9-test__res` | animation: @b7-saved 1.2s ease both | fixed | b7-saved keyframes: bench-saved now 0%/15% like the mock (was a 3 px linear fade) |
| `.b7-root button.b9-auto` | transition: border-color 160ms ease,background-color 160ms ease | match | button.bench-set__mode / __auto |
| `.b9-auto__sw` | transition: background-color 180ms ease | match | button.bench-set__mode / __auto |
| `.b9-auto__sw i` | transition: transform 200ms cubic-bezier(0.22,1,0.36,1) | match | button.bench-set__mode / __auto |
| `.b9-effect` | animation: @b7-saved 700ms ease both | fixed | b7-saved keyframes: bench-saved now 0%/15% like the mock (was a 3 px linear fade) |
| `.b9-pic-printer i,.b9-effect,.b9-test__res` | animation: none | fixed | b7-saved keyframes: bench-saved now 0%/15% like the mock (was a 3 px linear fade) |

## JS-driven motion (timers, view transitions, staged reveals)

| mock (station7.tsx) | app | status |
|---|---|---|
| `openRef`: row click -> `sw` out (200 ms) -> skeleton after 150 ms (min 300 ms) -> `in` (460 ms, 60 ms stagger) -> clear after 700 ms; calm path when reduced motion | `useParcelSwap` in `pages/bench/bench-page.tsx` (read-ahead prefetch decides fast vs slow) + `bench-swap-context.tsx` (skeleton at once in the skeleton beat) + `index.css` "Parcel switch" | missing->added |
| `vt('item')` after the server answers: stage info rolls, the product flies to its box row | `use-bench-verify-mutation.ts` calls `vt('item', apply, flight)`; keyframes and timings identical | match |
| `backToList` runs `vt('item')` | `BenchParcelView onClose` now runs `vt('item')` | fixed |
| `vt('parcel')` CSS (wipe / fill) | kept in index.css; neither the mock nor the app calls it any more (the mock never did, the app used it for the switch and no longer does) | n/a (dead in the mock) |
| Done: finished box stays 900 ms, then next parcel opens and the toast rises | `MOVE_ON_DELAY_MS = 900` in `bench-completion-panel.tsx` (open-next and toast both wait) | fixed |
| Done toast: bottom centre pill, 260 ms rise | `toast--bench` variant (`toast-provider.tsx`, index.css) | fixed |
| Rail collapse / expand: grid 300 ms, `b7-swap` 220 ms / 90 ms (rail 60 ms) | `.bench-columns` transition, `.bench-swap` animation | match |
| Copy tick shows for 1200 ms | `bench-copy-code.tsx` 1200 ms | match |
| Answer panel: `b6-in` 160 ms, flash ok 900 / err 1400 + nudge 220 / warn 1200, all delayed 120 ms | `.bench-answer--ok/err/warn` same values (checked by frame capture, motion.mjs scan-*) | match |
| Glow lean to the closed-box light, 1600 ms cubic-bezier(0.22,1,0.36,1) | `DashboardGlow` bench branch: tween 1.6 s, same curve (was a spring) | fixed |
| Server latency simulations (`later` 200/1400/2300 ms notify, 1900 label, 2600 document, 1500 size dialog, 700 dry run, 3600 leave note, `load` fast/normal/slow) | the app shows real responses; there is no UI motion behind these timers | n/a (mock simulation) |
| `prefers-reduced-motion`: `.b7-root *` 1 ms; `vt()` and `openRef` skip motion | per-rule `animation: none` / `transition: none` media blocks, `vt()` and `useParcelSwap` skip motion | match (equivalent) |

## Left, with the reason

- **Automations composer** (`b8-composer`, 280 ms from 28 px) is the shared `SidePanel` (framer tween 0.36 s from the edge); the composer was moved onto it on purpose (160070022) and the primitive serves every side panel in the app.
- **Automations confirm** (`b8-confirm`, 200 ms pop) is the shared `ConfirmDialog` (Radix).
- Both would need a motion prop on a shared primitive; say the word and it is a small change.


## Frame-capture results (motion.mjs, 1440 x 900, packer, light)

Pixel diff per progress point (threshold 0.5 %): scan-ok 0.22 / 1.44 / 0.23 / 0.23 / 0.23, scan-wrong 0.17 / 0.21 / 0.21 / 0.21 / 0.21,
scan-over 0.22 / 0.23 / 0.23 / 0.23 / 0.23, box-closes 0.21 / 0.46 / 0.70 / 0.58 / 0.24, rail-collapse 0.16 / 1.64 / 0.86 / 0.29 / 0.27,
rail-expand 0.16 / 1.32 / 0.79 / 0.22 / 0.20 (points 0 / 25 / 50 / 75 / 100 %). Every animation signature present in the app is present in the
mock with identical keyframes, delay, duration, easing and fill (no "only in app" entry except the carton tape start, a user override).
Diffs above 0.5 % are explained: scan-ok 25 % is the item flight (view-transition geometry differs because the layouts differ by a few px),
box-closes is the user-overridden carton flaps, the rail ones are the queue column re-flowing mid-slide.

Only-in-mock entries, all explained: (1) view-transition groups for unchanged box rows (invisible, nothing moves); (2) the mock replays
the 380 ms docs-card slide on EVERY re-render because its box component is re-created each render (a mock quirk, visible on a rail toggle);
the app plays it when the card mounts, which is the intent and is not replicated; (3) the box progress segment background transition, which the
app does not show because it swaps the whole box on close.

parcel-switch is captured staged (virtual page clock, checkpoints 0 / 120 / 250 / 330 / 500 / 800 / 1300 ms): at 0 ms both sides carry the
slide-out animations, at 500 ms both show the new parcel (diff 0.19 %). The stage-by-stage animation set could not be compared beyond that
(the seek after each checkpoint finishes the running animations), so the skeleton and slide-in beats are verified by code and CSS only. The mock
waits 80 ms of simulated latency that the app does not have.
Not framed: the done toast (needs the afterDone flow fixtures), automations composer / switch, packing rules and the order tab (no fixtures on this branch).

## Frame capture (motion.mjs)

`node apps/e2e/visual-parity/motion.mjs [--motion id] [--points 0,25,50,75,100]`. The document timeline is frozen through CDP
(`Animation.setPlaybackRate 0`) before the trigger, so each action's animations start at time 0 and wait; the signatures
(keyframes, delay, duration, iterations, easing, fill, direction) of mock and app are compared, then every animation is seeked
to p x (longest finite end time) through the Web Animations API, both pages are screenshotted and pixel-diffed. View
transition pseudo-elements are included. Output uses the run.mjs report format (page `motion`).
