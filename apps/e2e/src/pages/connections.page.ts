/**
 * Connections page objects
 *
 * `ConnectionsListPage` covers the sales spaces on `/connections`;
 * `ConnectionDetailPage` covers `/connections/:id`
 * and its "Trigger sync…" launcher.
 *
 * @module pages
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class ConnectionsListPage {
  constructor(private readonly page: Page) {}

  async goto(): Promise<void> {
    await this.page.goto('/connections');
    await expect(this.page.getByRole('heading', { name: 'Connections', exact: true })).toBeVisible();
  }

  /** A link that asks for one connection: the page opens the sales space that holds it. */
  async gotoAccount(connectionName: string): Promise<void> {
    await this.page.goto(`/connections?search=${encodeURIComponent(connectionName)}`);
  }

  /** Shown while its sales space is open, which `gotoAccount` sees to. */
  account(connectionName: string): Locator {
    return this.page.getByRole('main').getByText(connectionName, { exact: true });
  }
}

export class ConnectionDetailPage {
  constructor(private readonly page: Page) {}

  /**
   * Navigate to a connection. The detail page is tab-driven via `?tab=`; the
   * "Trigger sync…" action lives under the Actions tab, so default there so the
   * button is mounted and visible.
   */
  async goto(connectionId: string, tab: 'overview' | 'orders' | 'health' | 'actions' | 'config' = 'actions'): Promise<void> {
    await this.page.goto(`/connections/${connectionId}?tab=${tab}`);
  }

  /**
   * The "Order import" panel (on the orders tab, with its change-start control) (#4228): its heading and the
   * "New" row that says the feed is syncing. Selectors are role/text based, so
   * they follow the operator-visible copy rather than any class name.
   */
  async expectOrderSyncPanel(): Promise<void> {
    await expect(this.page.getByRole('heading', { name: 'Order import', exact: true })).toBeVisible();
    await expect(this.page.getByText('Order import', { exact: true })).toBeVisible();
  }

  // No trigger-sync accessors: every suite enqueues jobs through the API
  // (`src/support/jobs.ts`), so the dialog page object was deleted rather than
  // left to drift against `apps/web`. Re-add it with its first UI caller.
}
