/**
 * baselinkerPlugin tests (#4709)
 *
 * The plugin's static surface, its API namespace, and how the stored config maps
 * onto the edit form.
 *
 * @module plugins/baselinker
 */
import { describe, expect, it, vi } from 'vitest';

import { createBaselinkerApi } from '../../features/baselinker';
import { mergeStructuredIntoConfig } from '../../features/connections';
import { plugins } from '../index';
import { baselinkerConnectionConfig } from './baselinker-connection-config';
import { baselinkerPlugin } from './index';

const STORED = { inventoryId: 307, priceGroupId: 106, language: 'pl', custom: 'kept' };

describe('baselinkerPlugin', () => {
  it('should be registered under the baselinker platform and shown as Base', () => {
    expect(plugins).toContain(baselinkerPlugin);
    expect(baselinkerPlugin.platformType).toBe('baselinker');
    expect(baselinkerPlugin.platform?.displayName).toBe('Base');
    expect(baselinkerPlugin.platform?.setupCard?.to).toBe('/connections/new/baselinker');
    expect((baselinkerPlugin.build?.routes ?? []).map((route) => route.path)).toEqual([
      'connections/new/baselinker',
    ]);
  });
});

describe('createBaselinkerApi', () => {
  it('should send the pasted token in the body, never in the address', async () => {
    const request = vi.fn().mockResolvedValue({ catalogues: [] });

    await createBaselinkerApi(request).listCataloguesForToken('secret');

    expect(request).toHaveBeenCalledWith('/integrations/baselinker/catalogues', {
      method: 'POST',
      body: JSON.stringify({ token: 'secret' }),
    });
  });
});

describe('baselinkerConnectionConfig', () => {
  it('should read the stored numbers as picker values', () => {
    expect(baselinkerConnectionConfig.readConfigToForm(STORED)).toEqual({
      baselinkerPriceGroupId: '106',
      baselinkerLanguage: 'pl',
      baselinkerVariantAxes: '',
      baselinkerVariantSeparator: ',',
      baselinkerWarehouseId: '',
    });
  });

  it('should save a picked warehouse and clear it with null for the sum of all', () => {
    const saved = baselinkerConnectionConfig.applyToConfig(STORED, {
      baselinkerWarehouseId: 'bl_206',
    });

    expect(saved).toEqual({ ...STORED, warehouseId: 'bl_206' });
    expect(baselinkerConnectionConfig.readConfigToForm(saved)).toMatchObject({
      baselinkerWarehouseId: 'bl_206',
    });
    expect(baselinkerConnectionConfig.applyToConfig(saved, { baselinkerWarehouseId: '' })).toEqual({
      ...STORED,
      warehouseId: null,
    });
  });

  it('should save the variant axes as a list, keep the spaces of the separator and read both back', () => {
    const saved = baselinkerConnectionConfig.applyToConfig(STORED, {
      baselinkerVariantAxes: ' Colour , Size,',
      baselinkerVariantSeparator: ' - ',
    });

    expect(saved).toEqual({ ...STORED, variantAxes: ['Colour', 'Size'], variantSeparator: ' - ' });
    expect(baselinkerConnectionConfig.readConfigToForm(saved)).toMatchObject({
      baselinkerVariantAxes: 'Colour, Size',
      baselinkerVariantSeparator: ' - ',
    });
  });

  it('should clear emptied variant settings with null', () => {
    expect(
      baselinkerConnectionConfig.applyToConfig(STORED, {
        baselinkerVariantAxes: ' , ',
        baselinkerVariantSeparator: '',
      })
    ).toEqual({ ...STORED, variantAxes: null, variantSeparator: null });
  });

  it('should save a price group as a number and keep the rest of the config', () => {
    expect(
      mergeStructuredIntoConfig(
        STORED,
        { baselinkerPriceGroupId: '105' },
        baselinkerConnectionConfig
      )
    ).toEqual({ ...STORED, priceGroupId: 105 });
  });

  it('should clear the language with null, which the save merge cannot bring back', () => {
    expect(baselinkerConnectionConfig.applyToConfig(STORED, { baselinkerLanguage: '' })).toEqual({
      ...STORED,
      language: null,
    });
  });

  it.each([
    ['baselinkerPriceGroupId', '', false],
    ['baselinkerPriceGroupId', '12a', false],
    ['baselinkerPriceGroupId', '105', true],
    ['baselinkerLanguage', 'polish', false],
    ['baselinkerLanguage', '', true],
    ['baselinkerVariantAxes', 'Colour, colour', false],
    ['baselinkerVariantAxes', 'Colour, Size', true],
    ['baselinkerVariantAxes', '', true],
    ['baselinkerWarehouseId', 'bl_206', true],
    ['baselinkerWarehouseId', '', true],
    ['baselinkerWarehouseId', '206', false],
  ])('should judge %s = "%s" as valid: %s', (field, value, valid) => {
    const rule =
      baselinkerConnectionConfig.schemaShape[
        field as keyof typeof baselinkerConnectionConfig.schemaShape
      ];
    expect(rule?.safeParse(value).success).toBe(valid);
  });
});
