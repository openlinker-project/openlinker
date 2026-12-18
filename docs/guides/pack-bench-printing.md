# Pack bench: printing and sound

Each pack bench keeps its own settings, saved in that browser only (ADR-071). Open them from the user menu: "Ustawienia stanowiska".

## How paper comes out

- **Print dialog** (default): the browser asks for a printer on every print.
- **Kiosk mode**: start Chrome with `--kiosk-printing` and it prints to the default printer without asking. The bench page cannot detect this flag, so it only describes the effect; use "Wydrukuj stronę testową" to check.
- **PrintNode** is planned for v2 and is shown disabled.

## Printing by itself

Three switches decide what prints when a box closes: the label (once it is ready, including when it arrives later), the receipt or invoice (once it is issued, never for a gift), and the slip without prices (gift orders). Each paper prints at most once per opened box, and a paper already printed is never printed again.

## Sound

"Każdy skan" plays a tick per counted scan and a chord when the box closes, "Tylko błędy" plays only refusals (the default), "Cisza" nothing. Every sound has a visible counterpart on screen.
