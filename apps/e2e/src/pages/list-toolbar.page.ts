/**
 * List toolbar + Columns & sort panel page objects (#4557)
 *
 * Every list renders one `ListToolbar` (libs/ui) in a fixed order: search,
 * Filters, Columns & sort, Views. Views live only in the Views menu (no tabs)
 * and the toolbar carries no result count. "Columns & sort" opens a side panel
 * holding the personal field layout: fields stack under each other or get their
 * own column, by drag and drop or by the buttons next to each field, and the
 * layout is kept per person in localStorage.
 *
 * Selectors are the panel's accessible names (`saved-views.json` ->
 * `columnsPanel`), never CSS, except the toolbar root itself.
 *
 * @module pages
 */
import { expect, type Locator, type Page } from '@playwright/test';

export class ListToolbar {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.locator('.list-toolbar').first();
  }

  get filtersButton(): Locator {
    return this.root.getByRole('button', { name: /^.?\s*Filters/ });
  }

  get columnsButton(): Locator {
    return this.root.getByRole('button', { name: /Columns & sort/ });
  }

  get viewsButton(): Locator {
    return this.root.getByRole('button', { name: /^Views/ });
  }

  /**
   * The controls in the order the toolbar renders them, by role, so a spec can
   * assert "search, Filters, Columns & sort, Views" without caring about markup.
   */
  async controlOrder(): Promise<string[]> {
    return this.root.evaluate((root) => {
      const out: string[] = [];
      root.querySelectorAll('input[type="search"], button').forEach((el) => {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (el instanceof HTMLInputElement) out.push('search');
        else if (/Columns & sort/.test(text)) out.push('columns');
        else if (/^Views/.test(text)) out.push('views');
        else if (/Filters/.test(text)) out.push('filters');
      });
      return out.filter((v, i, a) => a.indexOf(v) === i);
    });
  }

  async openColumns(): Promise<ColumnsPanel> {
    await this.columnsButton.click();
    const panel = new ColumnsPanel(this.page);
    await expect(panel.root).toBeVisible();
    return panel;
  }

  /** Opens the Views menu and returns it. */
  async openViews(): Promise<Locator> {
    await this.viewsButton.click();
    const menu = this.page.getByRole('dialog', { name: 'Views' });
    await expect(menu).toBeVisible();
    return menu;
  }

  /** Picks a view from the Views menu by its name (the count, if any, is ignored). */
  async selectView(name: string): Promise<void> {
    const menu = await this.openViews();
    await menu.locator('.sv-menu__item').filter({ has: this.page.getByText(name, { exact: true }) }).click();
  }
}

export class ColumnsPanel {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.getByRole('dialog', { name: 'Columns & sort' });
  }

  /** The free columns (the locked first column is not a group). */
  get columns(): Locator {
    return this.root.getByRole('group', { name: /^Column \d+$/ });
  }

  /** "Suggested" or "Your layout" - the tag beside "Table layout". */
  get layoutTag(): Locator {
    return this.root.locator('.sv-fl-tag');
  }

  get restoreButton(): Locator {
    return this.root.getByRole('button', { name: 'Restore suggested layout' });
  }

  /** A field row inside the panel, by its visible label. */
  field(label: string): Locator {
    return this.root.locator('.sv-fl-field').filter({ has: this.page.locator('.sv-fl-label', { hasText: label }) });
  }

  /** The first "Under: ..." button the layout offers (a field alone in a column after the first). */
  get firstUnderButton(): Locator {
    return this.root.getByRole('button', { name: /^Put .+ under .+$/ }).first();
  }

  /** The first "Beside" button (a field in a stacked column). */
  get firstBesideButton(): Locator {
    return this.root.getByRole('button', { name: /^Put .+ beside, in its own column$/ }).first();
  }

  async close(): Promise<void> {
    await this.root.getByRole('button', { name: 'Done' }).last().click();
    await expect(this.root).toBeHidden();
  }
}
