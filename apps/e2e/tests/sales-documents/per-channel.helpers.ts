/**
 * Sales documents per channel - shared spec helpers (#4492)
 *
 * The round-11 mockup (`docs/plans/mockups/sales-documents-per-channel.html`) is Polish, so the
 * per-channel specs run the app in Polish and read it by its Polish copy; `usePolish` pins the
 * language before the app boots (the fixture only fills an empty slot with English). `setTheme`
 * and `atPhone` give the dark and 390x844 variants every screen is compared at, and `capture`
 * files the screenshot beside the mockup state it is compared with.
 *
 * @module tests/sales-documents
 */
import type { Page, TestInfo } from '@playwright/test';
import { shot } from '../../src/support/shot';

export const DESKTOP = { width: 1440, height: 900 } as const;
export const PHONE = { width: 390, height: 844 } as const;

export const PATHS = {
  rules: (country: string, extra = ''): string =>
    `/settings/sales-documents?country=${country}${extra}`,
  check: (query = ''): string => `/settings/sales-documents/check${query ? `?${query}` : ''}`,
  countries: '/settings/sales-documents/countries',
  connections: '/settings/sales-documents/connections',
  order: (id: string): string => `/orders/${encodeURIComponent(id)}?tab=shipping`,
} as const;

/** Run the app in Polish, the mockup's language. Must be called before the first `goto`. */
export async function usePolish(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('openlinker.locale', 'pl');
    } catch {
      // Storage blocked: the deployment default applies.
    }
  });
}

/** Dark or light, the way the theme toggle stores it; before the first `goto`. */
export async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem('openlinker.theme', value);
    } catch {
      // Storage blocked: the media query below still applies.
    }
  }, theme);
  await page.emulateMedia({ colorScheme: theme });
}

/** A screenshot named after the mockup state it is compared with (`data-state` in the mockup). */
export async function capture(page: Page, testInfo: TestInfo, state: string): Promise<void> {
  await shot(page, testInfo, state, 'sales-documents-per-channel');
}
