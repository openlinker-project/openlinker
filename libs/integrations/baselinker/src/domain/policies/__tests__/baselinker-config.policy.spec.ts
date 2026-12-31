import { parseBaselinkerConfig } from '../baselinker-config.policy';

describe('parseBaselinkerConfig', () => {
  it('should accept ids as numbers or digit strings and normalise the language', () => {
    expect(parseBaselinkerConfig({ inventoryId: 307, priceGroupId: '105', language: 'PL' })).toEqual({
      ok: true,
      config: {
        inventoryId: 307,
        priceGroupId: 105,
        language: 'pl',
        variantSeparator: ',',
        variantAxes: [],
        warehouseId: null,
      },
    });
  });

  it.each([undefined, null, ''])('should read warehouse %p as "every warehouse"', (warehouseId) => {
    expect(parseBaselinkerConfig({ inventoryId: 1, priceGroupId: 2, warehouseId })).toMatchObject({
      ok: true,
      config: { warehouseId: null },
    });
  });

  it('should keep a warehouse id as Base writes it', () => {
    expect(parseBaselinkerConfig({ inventoryId: 1, priceGroupId: 2, warehouseId: ' bl_206 ' })).toMatchObject({
      ok: true,
      config: { warehouseId: 'bl_206' },
    });
  });

  it.each([206, 'bl206', 'bl_', 'BL_206 x', {}])('should refuse warehouse %p', (warehouseId) => {
    const result = parseBaselinkerConfig({ inventoryId: 1, priceGroupId: 2, warehouseId });

    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual(['warehouseId']);
  });

  it.each([undefined, null, ''])('should read language %p as "the catalogue default"', (language) => {
    expect(parseBaselinkerConfig({ inventoryId: 1, priceGroupId: 2, language })).toMatchObject({
      ok: true,
      config: { language: null },
    });
  });

  it('should trim the axis names and keep the spaces of the separator', () => {
    expect(
      parseBaselinkerConfig({
        inventoryId: 1,
        priceGroupId: 2,
        variantSeparator: ' - ',
        variantAxes: [' Kolor ', 'Rozmiar'],
      }),
    ).toMatchObject({
      ok: true,
      config: { variantSeparator: ' - ', variantAxes: ['Kolor', 'Rozmiar'] },
    });
  });

  it.each([['Kolor'], [['Kolor', 'kolor']], [['Kolor', ' ']], [[1]], [{}]].map(([value]) => [value]))(
    'should refuse variant axes %p',
    (variantAxes) => {
      const result = parseBaselinkerConfig({ inventoryId: 1, priceGroupId: 2, variantAxes });

      expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual(['variantAxes']);
    },
  );

  it('should name every bad key at once', () => {
    const result = parseBaselinkerConfig({
      inventoryId: 0,
      priceGroupId: 'abc',
      language: 'polski',
      variantSeparator: 1,
      variantAxes: '',
    });

    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual([
      'inventoryId',
      'priceGroupId',
      'language',
      'variantSeparator',
      'variantAxes',
    ]);
  });

  it.each([undefined, null, {}])('should refuse config %p', (config) => {
    expect(parseBaselinkerConfig(config).ok).toBe(false);
  });
});
