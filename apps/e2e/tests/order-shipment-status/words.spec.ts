/**
 * Every state of the mockup says the same word on both lists (#4662, #4665)
 *
 * SEEDED data.
 *
 * @module tests/order-shipment-status
 */
import { test, expect } from '../../src/fixtures/test';
import { OrderStatusPage } from '../../src/pages/order-status.page';
import { SCENARIOS, clearOrderShipmentStatus, seedOrderShipmentStatus } from '../../src/support/order-shipment-status-seed';

/** Title and button of the panel, per order. `null`: the badge opens nothing. */
const ORDERS: Readonly<Record<number, readonly [title: string, button?: string] | null>> = {
  1061: ['Ktoś właśnie to pakuje'],
  1060: ['Brakuje pełnej płatności'],
  1059: ['Produkt nie jest dopasowany', 'Dopasuj produkt'],
  1058: ['Paczka jest spakowana', 'Przejdź do wysyłki'],
  1057: ['Paczka jest oznaczona jako nadana'],
  1056: ['Paczka jest w drodze'],
  1055: ['Czeka na spakowanie', 'Zobacz, co spakować'],
  1054: null,
  1053: ['Przewoźnik odrzucił etykietę', 'Otwórz zamówienie'],
  1052: ['Termin dostawy minął', 'Zobacz przesyłkę'],
  1051: null,
  1050: ['Przewoźnik ma kłopot z doręczeniem', 'Zobacz przesyłkę'],
  1049: ['Nie ma jeszcze etykiety', 'Przejdź do etykiety'],
  1048: ['Przewoźnik odesłał paczkę do Ciebie', 'Zobacz przesyłkę'],
  1047: ['Etykieta została anulowana', 'Przejdź do etykiety'],
  1046: ['Zamówienie jest oznaczone jako zwrócone', 'Otwórz zamówienie'],
  1045: ['Ktoś wstrzymał to zamówienie', 'Zobacz, dlaczego'],
  1044: ['Anulowane, ale ma gotową etykietę', 'Przejdź do etykiety'],
  1043: ['Nie wiemy, czy etykieta powstała', 'Przejdź do etykiety'],
};
/** The "Działanie" column of the shipments list. */
const TODO: Readonly<Record<number, string>> = {
  1049: 'Dokończ', 1061: 'Nadaj', 1058: 'Nadaj', 1055: 'Nadaj', 1053: 'Popraw', 1045: 'Nie nadawaj',
  1044: 'Nie nadawaj', 1043: 'Sprawdź', 1050: 'Sprawdź', 1052: 'Sprawdź', 1048: 'Sprawdź',
};

test.describe('order and shipment status: words', () => {
  test.beforeAll(() => seedOrderShipmentStatus());
  test.afterAll(clearOrderShipmentStatus);

  test('orders list: word, panel title and button for each of the 19 orders', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/orders');
    for (const s of SCENARIOS) {
      await test.step(`#${s.n} ${s.item}`, async () => {
        await list.expectWord(s.item, s.order);
        const says = ORDERS[s.n];
        if (says === null) {
          await expect(list.row(s.item).locator('button.word-badge')).toHaveCount(0);
          return;
        }
        const panel = await list.explain(s.item);
        await expect(panel.locator('strong').first()).toHaveText(says[0]);
        const button = panel.locator('.button');
        await expect(button).toHaveCount(says[1] ? 1 : 0);
        if (says[1]) await expect(button).toHaveText(says[1]);
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
      });
    }
  });

  test('shipments list: word and what to do for each parcel, return label included', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/shipments');
    await expect(list.rows).toHaveCount(17);
    for (const s of SCENARIOS) {
      if (!s.shipment) continue;
      const row = list.rows.filter({ hasText: `#${s.n}` }).filter({ hasNotText: 'Zwrot' });
      await expect(list.badge(row), `#${s.n}`).toHaveClass(new RegExp(`word-badge--${s.shipment}\\b`));
      const todo = TODO[s.n];
      if (todo) await expect(row, `#${s.n}`).toContainText(todo);
      else await expect(row, `#${s.n}`).not.toContainText(/Dokończ|Nadaj|Popraw|Nie nadawaj|Sprawdź/);
    }
    const back = list.rows.filter({ hasText: 'Zwrot' });
    await expect(back).toHaveCount(1);
    await list.badge(back).click();
    await expect(list.panel).toContainText('Etykieta zwrotna jest gotowa');
  });

  test('nothing is written under the badge, at any width', async ({ page }) => {
    const list = new OrderStatusPage(page);
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await list.open('/orders');
      const extra = await page.locator('main .word-badge:visible').evaluateAll((badges) =>
        badges.filter((b) => {
          const box = b.closest('.word-badge-anchor') ?? b;
          return (box.parentElement?.innerText ?? '').trim() !== (b as HTMLElement).innerText.trim();
        }).length,
      );
      expect(extra, `at ${width} px`).toBe(0);
    }
  });

  test('the panel button opens the order at the label card and back leads to shipments', async ({ page }) => {
    const list = new OrderStatusPage(page);
    await list.open('/shipments');
    const row = list.rows.filter({ hasText: '#1052' });
    await list.badge(row).click();
    await list.panel.getByRole('link', { name: 'Zobacz przesyłkę' }).click();
    await expect(page).toHaveURL(/\/orders\/ol_order_oss1052\?tab=shipping&from=shipments#shipment$/);
    await page.getByRole('link', { name: /Przesyłki$/ }).and(page.locator('main a')).first().click();
    await expect(page).toHaveURL(/\/shipments/);
  });
});
