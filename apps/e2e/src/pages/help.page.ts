/**
 * Help page object (#4563)
 *
 * `/help` lists every guide in the app as a card (`help-card-<id>`) with a
 * search box (`help-search`). Guides for the page the operator came from
 * (`?from=<path>`) come first, in the `help-group-here` section. Each card's
 * "Open the guide" opens the same guide drawer its page uses. The `?` shortcut
 * that opens a page's guide is switched off here, because the page mounts one
 * guide per card.
 *
 * @module pages
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class HelpPage {
  constructor(private readonly page: Page) {}

  async goto(from?: string): Promise<void> {
    await this.page.goto(from ? `/help?from=${encodeURIComponent(from)}` : '/help');
    await expect(this.page.getByRole('heading', { name: 'Help', exact: true })).toBeVisible();
  }

  get search(): Locator {
    return this.page.getByTestId('help-search');
  }

  get cards(): Locator {
    return this.page.locator('[data-testid^="help-card-"]');
  }

  card(id: string): Locator {
    return this.page.getByTestId(`help-card-${id}`);
  }

  get hereGroup(): Locator {
    return this.page.getByTestId('help-group-here');
  }

  async openGuide(id: string): Promise<void> {
    await this.card(id).getByRole('button', { name: 'Open the guide' }).click();
  }
}
