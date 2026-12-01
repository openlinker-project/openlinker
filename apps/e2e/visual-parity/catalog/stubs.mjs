/**
 * Stubs: one entry per page that has no populated states yet, so `--page` selects them and the
 * runner reports them as `stub` instead of silently skipping. The full list to fill is in STATES.md.
 */
const stub = (page, title) => ({ id: `${page}-todo`, page, title, roles: [], vps: [], themes: [], stub: true });

export default [
  stub('order', 'Order, tab "Wysyłka i dokumenty" (#zamowienie): see STATES.md'),
  stub('packing', 'Settings -> Packing rules (#pakowanie): see STATES.md'),
  stub('automations', 'Automations index, trigger page, composer, dry run, run log (#automatyzacje*, #dziennik*): see STATES.md'),
];
