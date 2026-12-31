import { parseBaselinkerConfig } from '../baselinker-config.policy';

describe('parseBaselinkerConfig', () => {
  it('should accept ids as numbers or digit strings and normalise the language', () => {
    expect(parseBaselinkerConfig({ inventoryId: 307, priceGroupId: '105', language: 'PL' })).toEqual({
      ok: true,
      config: { inventoryId: 307, priceGroupId: 105, language: 'pl' },
    });
  });

  it.each([undefined, null, ''])('should read language %p as "the catalogue default"', (language) => {
    expect(parseBaselinkerConfig({ inventoryId: 1, priceGroupId: 2, language })).toMatchObject({
      ok: true,
      config: { language: null },
    });
  });

  it('should name every bad key at once', () => {
    const result = parseBaselinkerConfig({ inventoryId: 0, priceGroupId: 'abc', language: 'polski' });

    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual([
      'inventoryId',
      'priceGroupId',
      'language',
    ]);
  });

  it.each([undefined, null, {}])('should refuse config %p', (config) => {
    expect(parseBaselinkerConfig(config).ok).toBe(false);
  });
});
