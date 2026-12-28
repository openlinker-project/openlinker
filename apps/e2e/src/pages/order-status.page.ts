/**
 * The status word on the orders list, the shipments list and the order page (#4661)
 *
 * Works in Polish, the language of the text table in #4665.
 *
 * @module pages
 */
import { expect, type Locator, type Page } from '@playwright/test';
import type { StatusKind } from '../support/order-shipment-status-seed';

export const WORD: Readonly<Record<StatusKind, string>> = {
  todo: 'Do wysłania',
  hold: 'Wstrzymane',
  bad: 'Problem',
  sent: 'Wysłane',
  done: 'Doręczone',
  off: 'Anulowane',
};

export class OrderStatusPage {
  readonly panel: Locator;

  constructor(private readonly page: Page) {
    this.panel = page.locator('.word-badge-panel');
  }

  /** `?lang=pl` is saved, so later visits stay in Polish. The what's-new window covers the first page of a session. */
  async open(path: string): Promise<void> {
    await this.page.goto(`${path}${path.includes('?') ? '&' : '?'}lang=pl`);
    await expect(this.page.locator('main .word-badge').first()).toBeVisible();
    const news = this.page.getByRole('dialog').getByRole('button', { name: 'Zamknij' }).last();
    if (await news.isVisible()) await news.click();
  }

  get rows(): Locator {
    return this.page.locator('main tbody tr');
  }

  row(item: string): Locator {
    return this.rows.filter({ hasText: item }).first();
  }

  /** The row of an order whose product names are not known up front, on either list. */
  rowOf(orderId: string): Locator {
    return this.page.locator(`main tbody tr:has([href*="${orderId}"], [aria-label*="${orderId}"])`).first();
  }

  badge(scope: Locator | Page): Locator {
    return scope.locator('.word-badge').first();
  }

  async expectWord(item: string, kind: StatusKind): Promise<void> {
    const badge = this.badge(this.row(item));
    await expect(badge).toHaveText(WORD[kind]);
    await expect(badge).toHaveClass(new RegExp(`word-badge--${kind}\\b`));
  }

  /** Pins the panel with a click. */
  async explain(item: string): Promise<Locator> {
    await this.badge(this.row(item)).click();
    await expect(this.panel).toBeVisible();
    return this.panel;
  }

  async openLabelCard(orderId: string): Promise<void> {
    await this.open(`/orders/${orderId}?tab=shipping`);
  }

  /** Opens "Filtry" and returns the six status choices. */
  async statusFilter(): Promise<Locator> {
    await this.page.getByRole('button', { name: /^.?\s*Filtry/ }).first().click();
    const panel = this.page.getByRole('dialog', { name: 'Wszystkie filtry' });
    await expect(panel).toBeVisible();
    const section = panel.locator('details.filter-section').filter({ hasText: 'Status' }).first();
    if ((await section.getAttribute('open')) === null) await section.locator('summary').click();
    return section;
  }
}
