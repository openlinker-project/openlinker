/**
 * InPost Von Halsky plugin tests
 *
 * Pins the plugin's static surface and that no operator can mistake it for the
 * InPost shipping plugin, in either language.
 */
import { describe, expect, it } from 'vitest';
import { loadMessages } from '../../shared/i18n';
import { setActiveLocale } from '../../shared/i18n/active-locale';
import { inpostPlugin } from '../inpost';
import { plugins } from '../index';
import { inpostVonHalskyPlugin } from './index';
import { vonHalskyOfferValidation } from './vonhalsky-offer-validation';

describe('inpostVonHalskyPlugin', () => {
  it('should be registered under the platform type of the API plugin', () => {
    expect(plugins).toContain(inpostVonHalskyPlugin);
    expect(inpostVonHalskyPlugin.platformType).toBe('inpost-vonhalsky');
  });

  it('should send the setup card to its own setup route', () => {
    const paths = (inpostVonHalskyPlugin.build?.routes ?? []).map((route) => route.path);
    expect(paths).toEqual(['connections/new/inpost-vonhalsky']);
    expect(inpostVonHalskyPlugin.platform?.setupCard?.to).toBe('/connections/new/inpost-vonhalsky');
  });

  it('should stand among the sales channels of the connections page', () => {
    const tile = inpostVonHalskyPlugin.platform?.setupCard?.tile;
    expect(tile?.place).toBe('sales');
    expect(tile?.wizard).toBe(inpostVonHalskyPlugin.build?.routes?.[0]);
    expect(Object.keys(tile?.jobs ?? {})).toEqual(['offers', 'orders']);
    expect(tile?.loginFields?.map(({ key, secret }) => [key, secret === true])).toEqual([
      ['clientId', false],
      ['clientSecret', true],
    ]);
  });

  it('should contribute config editing, credentials and its own test wording', () => {
    expect(inpostVonHalskyPlugin.platform?.StructuredConfigSection).toBeDefined();
    expect(inpostVonHalskyPlugin.platform?.connectionConfig).toBeDefined();
    expect(inpostVonHalskyPlugin.platform?.CredentialsPanel).toBeDefined();
    expect(inpostVonHalskyPlugin.platform?.describeTestFailure).toBeDefined();
  });

  it('should offer listing from OpenLinker with its own row checks', () => {
    expect(inpostVonHalskyPlugin.platform?.offerValidation).toBe(vonHalskyOfferValidation);
    expect(inpostVonHalskyPlugin.platform?.supportsListingEdit).toBe(true);
  });

  it.each([
    ['en', 'InPost Buy - sales in the InPost app', 'InPost - shipping labels'],
    ['pl', 'InPost Buy - sprzedaż w aplikacji InPost', 'InPost - etykiety nadawcze'],
  ] as const)('should name the two InPost products apart in %s', async (locale, sales, shipping) => {
    await loadMessages(locale);
    setActiveLocale(locale);
    expect(inpostVonHalskyPlugin.platform?.displayName).toBe(sales);
    expect(inpostVonHalskyPlugin.platform?.setupCard?.title).toBe(sales);
    expect(inpostPlugin.platform?.displayName).toBe(shipping);
    expect(inpostPlugin.platform?.setupCard?.title).toBe(shipping);
    expect(inpostVonHalskyPlugin.platform?.shortLabel).not.toBe(inpostPlugin.platform?.shortLabel);
  });
});
