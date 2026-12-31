/** Shared by the specs of the sales spaces page: a stubbed install, a view and a page object. */
import { devices, test as base, type Browser, type BrowserContext } from '@playwright/test';
import { SalesSpacesPageObject } from '../../src/pages/sales-spaces.page';
import { stubApi, type InstallName, type Stub } from '../../src/support/connections-stub';

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['iPhone 13'];
export const VIEWS = {
  '1440': { viewport: { width: 1440, height: 900 } },
  '1280 dark': { viewport: { width: 1280, height: 900 } },
  '390': { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch },
} as const;
export type View = keyof typeof VIEWS;

export async function newContext(browser: Browser, view: View, locale: 'pl' | 'en' = 'pl'): Promise<BrowserContext> {
  const context = await browser.newContext({
    ...VIEWS[view],
    locale: locale === 'pl' ? 'pl-PL' : 'en-GB',
    timezoneId: 'Europe/Warsaw',
    reducedMotion: 'reduce',
  });
  await context.addInitScript(
    ([language, dark]) => {
      window.localStorage.setItem('openlinker.locale', String(language));
      if (dark) window.localStorage.setItem('openlinker.theme', 'dark');
    },
    [locale, view === '1280 dark'] as const
  );
  return context;
}

export interface Opened {
  readonly salesSpaces: SalesSpacesPageObject;
  readonly stub: Stub;
}

export const test = base.extend<{ openSalesSpaces: (install: InstallName, view: View, query?: string) => Promise<Opened> }>({
  openSalesSpaces: async ({ browser }, use) => {
    const open: BrowserContext[] = [];
    await use(async (install, view, query) => {
      const context = await newContext(browser, view);
      open.push(context);
      const stub = await stubApi(context, install);
      const salesSpaces = new SalesSpacesPageObject(await context.newPage());
      await salesSpaces.open(query);
      return { salesSpaces, stub };
    });
    await Promise.all(open.map((context) => context.close()));
  },
});
export { expect } from '@playwright/test';
