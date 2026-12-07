# Slice b2: exceptions (1440 light, threshold 0.5%)

Entries: external events (17), hold reasons (8), channel and shop (4 channel/mirror + 3 load) = 32 per role, packer / operator / admin
= 96. Regenerate with
`node run.mjs --page bench --vp 1440 --theme light --role <r> --prefix b2- --out out-b2-<r>`.

A pass under 0.5% is not proof for a small element (a message box is well under 1% of the page), so every entry was also read as a
side-by-side crop (`lib/side.mjs`), not only by percentage.

## Exceptions

| id | roles | what differs | reason |
|---|---|---|---|
| b2-ev-loading | all | mock shows "Otwieranie paczki / Chwilę." with a spinner and also a loading queue column | The app has no such state. A parcel opening shows the delayed skeleton (`b2-load-slow`), and the queue and the parcel are separate queries, so the queue never loads with the parcel. Kept in the catalog so the gap stays visible. |
| b2-ev-error, b2-load-error | all | app header has no amount, so the "ship by" line sits on row one instead of row two, and the body is shifted by one header row | An unreadable parcel has no total, and the queue row does not carry one. The mock draws the amount from its own data. Everything else (icon, title, body, button) matches. |
| b2-load-slow | all | same one-row header shift, plus a shorter documents skeleton card | Same cause (no amount without the parcel). |

Final run: 96 entries (32 x packer / operator / admin), 0 errors. Over 0.5%: b2-ev-loading (1.7-1.8), b2-ev-error (0.53-0.73), b2-load-slow (10.2), b2-load-error (1.5-1.7), each for all three roles. All other 84 pass.

## Passing, with a known residue

- b2-ev-server: the app says "OpenLinker nie odpowiada" where the mock says "system" (copy of the Polish translation batch, #3967, kept), and the "last saved" sentence is not shown by the app in this fixture.
- b2-ev-elsewhere: the label card lacks "Zmień rozmiar" for a parcel closed by someone else.
- Staff roles are not the parcel's packer, so the reassigned event is driven from a parcel assigned to the staff user (u9) first; the mock shows the event for every role.

## Decisions in force

- Staff topbar is masked on both sides (shared with b1): the app's environment badge differs from the mock's.
- Hold reasons, cancelled, reassigned, gone, collision, no network, queue messages, channel answers and mirror-off match.
- The mock's panel is hidden; its buttons are driven by DOM clicks.
