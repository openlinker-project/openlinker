/**
 * Base test data
 *
 * Rows shaped like live answers (2026-12-29), with made-up ids, and a fake Base that answers
 * by method, so a spec asserts what is SENT as well as what is mapped.
 */
import type { Connection } from '@openlinker/core/identifier-mapping';

import type { BaselinkerProduct } from '../domain/types/baselinker-api.types';

export const CONNECTION_ID = 'conn-1';
export const TOKEN = '1-2-SECRET';

export function baseConnection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: CONNECTION_ID,
    platformType: 'baselinker',
    name: 'Base',
    status: 'active',
    config: { inventoryId: 307, priceGroupId: '105', language: 'pl' },
    credentialsRef: 'db:cred-1',
    enabledCapabilities: ['ProductMaster'],
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  } as Connection;
}

/** A simple product with photos, features and a manufacturer. */
export const MUG: BaselinkerProduct = {
  parent_id: 0,
  sku: 'UI-SIMPLE-001',
  ean: '2000000000015',
  tax_rate: 23,
  weight: 0.35,
  height: 10,
  width: 9,
  length: 12,
  category_id: 202,
  manufacturer_id: 501,
  text_fields: {
    name: 'Kubek ceramiczny Poranek 330 ml',
    features: { Materiał: 'Ceramika', Pojemność: '330 ml' },
    description: '<h2>Kubek Poranek</h2>',
  },
  prices: { '105': 29.9 },
  images: { '1': 'https://img.test/kubek-1.png', '2': 'https://upload.cdn.baselinker.com/kubek-2.jpg' },
};

export const SHIRT_IMAGE = 'https://img.test/shirt.png';
export const SHIRT_BLACK_IMAGE = 'https://img.test/shirt-black.png';

/** A product with two variants: the first states its own data, the second inherits everything. */
export const SHIRT: BaselinkerProduct = {
  parent_id: 0,
  sku: 'SEED-VAR-0001',
  ean: '',
  tax_rate: 23,
  weight: 0.1,
  height: 5,
  width: 10,
  length: 15,
  category_id: 204,
  manufacturer_id: 0,
  text_fields: { name: 'Koszulka Fjord 1', features: { Skład: '100% bawełna' } },
  prices: { '105': 49.9 },
  images: { '1': SHIRT_IMAGE },
  variants: {
    '11': { name: 'Koszulka Fjord 1, Czarny, M', sku: 'BLK-M', prices: { '105': 49.9 } },
    '12': { name: 'Koszulka Fjord 1, Biały, M', sku: 'WHT-M', prices: { '105': '64.90' } },
  },
};

export const SHIRT_BLACK: BaselinkerProduct = {
  parent_id: 10,
  sku: 'BLK-M',
  ean: '2000000016504',
  tax_rate: 23,
  weight: 0,
  height: 0,
  width: 0,
  length: 0,
  category_id: 0,
  manufacturer_id: 0,
  text_fields: { name: 'Koszulka Fjord 1, Czarny, M', features: { Kolor: 'Czarny', Rozmiar: 'M' } },
  prices: { '105': 49.9 },
  images: { '1': SHIRT_BLACK_IMAGE },
};

export const SHIRT_WHITE: BaselinkerProduct = {
  ...SHIRT_BLACK,
  sku: 'WHT-M',
  ean: '2000000016511',
  text_fields: { name: 'Koszulka Fjord 1, Biały, M', features: { Skład: '100% bawełna' } },
  prices: { '105': '64.90' },
  images: { '1': SHIRT_IMAGE },
};

export const CATEGORIES = [
  { category_id: 201, name: 'Dom i kuchnia', parent_id: 0 },
  { category_id: 202, name: 'Kubki', parent_id: 201 },
  { category_id: 203, name: 'Odzież', parent_id: 0 },
  { category_id: 204, name: 'Koszulki', parent_id: 203 },
];

type Params = Record<string, unknown>;
/** A body, or a function of the sent parameters that returns one. */
type Answer = object | ((params: Params) => unknown);

export interface FakeBase {
  readonly fetch: jest.Mock;
  /** Methods in call order. */
  methods(): string[];
  /** The decoded `parameters` of every call to `method`. */
  paramsOf(method: string): Params[];
}

/** Answers `{ status: 'SUCCESS', ...answers[method] }`; an answer with its own `status` is sent as is. */
export function fakeBase(answers: Record<string, Answer>): FakeBase {
  const calls: Array<{ method: string; params: Params }> = [];
  const fetch = jest.fn((_url: string, init: { body: string }) => {
    const form = new URLSearchParams(init.body);
    const method = form.get('method') ?? '';
    const params = JSON.parse(form.get('parameters') ?? '{}') as Params;
    calls.push({ method, params });
    const answer = answers[method];
    const body = typeof answer === 'function' ? (answer as (p: Params) => unknown)(params) : answer;
    return Promise.resolve(
      new Response(JSON.stringify({ status: 'SUCCESS', ...(body as object) }), { status: 200 }),
    );
  });
  return {
    fetch,
    methods: () => calls.map((call) => call.method),
    paramsOf: (method) => calls.filter((call) => call.method === method).map((call) => call.params),
  };
}

/** `getInventoryProductsData` over a fixed catalogue: ids Base does not have are left out. */
export function productsData(catalogue: Record<string, BaselinkerProduct>): Answer {
  return (params: Params) => ({
    products: Object.fromEntries(
      (params.products as number[])
        .map(String)
        .filter((id) => id in catalogue)
        .map((id) => [id, catalogue[id]]),
    ),
  });
}
