/**
 * Orders list + detail page objects
 *
 * `OrdersListPage` covers `/orders` (KPI strip + DataTable); `OrderDetailPage`
 * covers `/orders/:internalOrderId` and the composed invoice panel.
 * Primarily consumed by the follow-up post-purchase segments (S5-S9).
 *
 * @module pages
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { InvoicePanel } from './invoice-panel.page';

export class OrdersListPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/orders');
    await expect(this.page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
  }

  /**
   * The one-word status button of a row (#4562). It opens the "Status details"
   * popover, which holds every other badge and, for a failed sync, Retry.
   */
  statusWord(rowText: string): Locator {
    return this.row(rowText).getByRole('button', { name: /^Status: .+\. Show details$/ });
  }

  /** Opens a row's status popover and returns it. */
  async openStatusDetails(rowText: string): Promise<Locator> {
    await this.statusWord(rowText).click();
    const popover = this.page.locator('.order-status-pop');
    await expect(popover).toBeVisible();
    return popover;
  }

  /** A row locator matched by visible text (order id/number/customer). */
  row(text: string): Locator {
    return this.page.getByRole('row').filter({ hasText: text });
  }

  /**
   * `tab` selects the order-detail tab (`?tab=`, #4286). The invoice panel lives
   * on `documents`; the default is the Overview tab.
   */
  async open(internalOrderId: string, tab?: string): Promise<OrderDetailPage> {
    await this.page.goto(`/orders/${internalOrderId}${tab ? `?tab=${tab}` : ''}`);
    const detail = new OrderDetailPage(this.page);
    await detail.expectVisible();
    return detail;
  }
}

export class OrderDetailPage {
  constructor(private readonly page: Page) {}

  async expectVisible(): Promise<void> {
    await expect(this.page.getByRole('heading', { name: 'Order detail' })).toBeVisible();
  }

  // No `shipment` accessor: the shipping suite drives dispatch through the API
  // (`src/support/shipments.ts`), never through the order-detail panel, so the
  // panel page object was deleted rather than left to drift against `apps/web`.
  get invoice(): InvoicePanel {
    return new InvoicePanel(this.page);
  }
}
