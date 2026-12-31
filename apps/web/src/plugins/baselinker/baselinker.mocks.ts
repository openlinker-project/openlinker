/**
 * Base plugin test fixtures
 *
 * Two catalogues of one Base account, shared by the plugin's own specs.
 *
 * @module plugins/baselinker
 */
import type { BaselinkerCatalogue } from '../../features/baselinker';

export const BASELINKER_CATALOGUES: BaselinkerCatalogue[] = [
  {
    id: '307',
    name: 'Main',
    isDefault: true,
    languages: ['pl', 'en'],
    defaultLanguage: 'pl',
    defaultPriceGroupId: '106',
    priceGroups: [
      { id: '105', name: 'Wholesale', currency: 'EUR' },
      { id: '106', name: 'Retail', currency: 'PLN' },
    ],
    warehouses: [
      { id: 'bl_206', name: 'Main warehouse', isDefault: true },
      { id: 'bl_207', name: 'Outlet store', isDefault: false },
    ],
  },
  {
    id: '308',
    name: 'Outlet',
    isDefault: false,
    languages: ['en'],
    defaultLanguage: 'en',
    defaultPriceGroupId: null,
    priceGroups: [{ id: '105', name: 'Wholesale', currency: 'EUR' }],
    warehouses: [{ id: 'bl_208', name: 'Outlet', isDefault: true }],
  },
];
