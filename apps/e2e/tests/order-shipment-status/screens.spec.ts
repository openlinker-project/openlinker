/**
 * One screenshot of every mockup state: 1440 px light and dark, 390 px light (#4661)
 *
 * SEEDED data. The files land in `screenshots/order-shipment-status/` under the
 * names of the references in `docs/plans/mockups/order-shipment-status/`, so
 * the two folders can be put side by side.
 *
 * @module tests/order-shipment-status
 */
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage, WORD } from '../../src/pages/order-status.page';
import { OSS_READER, SCENARIOS, clearOrderShipmentStatus, orderIdOf, seedOrderShipmentStatus } from '../../src/support/order-shipment-status-seed';
import { shot } from '../../src/support/shot';

/** The order each label-card state of the mockup shows. */
const CARDS = {
  do: 1058, wyslane: 1057, doreczone: 1054, wstrzymane: 1060, problem: 1053, klopot: 1050,
  termin: 1052, niepewne: 1043, etykieta: 1045, anulowane: 1051,
} as const;
const STATES: Readonly<Record<string, string>> = {
  zamowienia: '/orders',
  przesylki: '/shipments',
  filtr: '/orders?orderStatus=todo',
  wstrzymane: '/shipments?status=held',
  ...Object.fromEntries(Object.entries(CARDS).map(([name, n]) => [`z-${name}`, `/orders/${orderIdOf(n)}?tab=shipping`])),
};
const LOOKS = [
  ['desktop.light', 1440, 'light'],
  ['desktop.dark', 1440, 'dark'],
  ['phone.light', 390, 'light'],
] as const;

test.describe('order and shipment status: every mockup state', () => {
  test.beforeAll(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  for (const [look, width, theme] of LOOKS) {
    test(look, async ({ page, context, env }, info) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((value) => window.localStorage.setItem('openlinker.theme', value), theme);
      const list = new OrderStatusPage(page);
      for (const [state, path] of Object.entries(STATES)) {
        await list.open(path);
        const n = CARDS[state.slice(2) as keyof typeof CARDS];
        if (n) await expect(page.locator('main .word-badge').first()).toHaveText(WORD[SCENARIOS.find((s) => s.n === n)!.order]);
        await shot(page, info, `${state}.${look}`, 'order-shipment-status');
      }
      await context.request.post(`${env.apiUrl}/v1/auth/login`, { data: { username: OSS_READER, password: env.adminPass } });
      await list.open('/shipments');
      await expect(page.getByText('Nie nadawaj')).toHaveCount(0);
      await shot(page, info, `podglad.${look}`, 'order-shipment-status');
    });
  }
});
