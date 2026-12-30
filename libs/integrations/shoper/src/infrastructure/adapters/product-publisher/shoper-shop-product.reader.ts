/**
 * Shoper Shop Product Reader (#4729)
 *
 * The products a Shoper shop already has, for `ShopProductLister`. The position is the
 * last product id, so a product added or deleted meanwhile moves no other one.
 *
 * Ids: a product without variants is its product id, with the stock id its orders name.
 * A variant is `{productId}:{stockId}`, because product and stock ids count separately
 * and can be the same number.
 *
 * Shoper drops a filter it does not accept without saying so, and would then answer every
 * page with the first one. A page that starts at or before the position is refused.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/product-publisher
 */
import type { ShopProductListItem, ShopProductPage } from '@openlinker/core/listings';

import { ShoperNetworkError } from '../../../domain/exceptions/shoper-network.error';
import { partitionSellableShoperStocks } from '../../../domain/policies/shoper-sellable-stocks.policy';
import type { ShoperProduct, ShoperStock } from '../../../domain/types/shoper-api.types';
import type { ShoperHttpClient } from '../../http/shoper-http-client';
import { fetchShoperPage, SHOPER_MAX_PAGE_SIZE } from '../../http/shoper-pagination';
import { fetchShoperStocksForProducts } from '../../http/shoper-stocks';
import {
  pickShoperTranslation,
  resolveShoperVariantAttributes,
  shoperStockOptionPairs,
} from '../../mappers/shoper-product.mapper';
import {
  ShoperOptionTableProvider,
  type ShoperOptionEntry,
} from '../../shop-context/shoper-option-table.provider';
import type { ShoperShopContextProvider } from '../../shop-context/shoper-shop-context.provider';

export class ShoperShopProductReader {
  private readonly options: ShoperOptionTableProvider;

  constructor(
    private readonly client: ShoperHttpClient,
    private readonly shopContext: ShoperShopContextProvider
  ) {
    this.options = new ShoperOptionTableProvider(client);
  }

  async readPage(cursor: string | null): Promise<ShopProductPage> {
    const after = Number(cursor ?? 0);
    const { items: products } = await fetchShoperPage<ShoperProduct>(this.client, '/products', {
      page: 1,
      limit: SHOPER_MAX_PAGE_SIZE,
      query: {
        order: 'product_id ASC',
        ...(cursor === null ? {} : { filters: JSON.stringify({ product_id: { '>': after } }) }),
      },
    });
    if (products.length === 0) {
      return { items: [], nextCursor: null };
    }
    if (Number(products[0].product_id) <= after) {
      throw new ShoperNetworkError('Shoper ignored the position filter on /products');
    }

    const { language } = await this.shopContext.get();
    const stocks = await fetchShoperStocksForProducts(
      this.client,
      products.map(({ product_id: id }) => id)
    );
    const items: ShopProductListItem[] = [];
    for (const product of products) {
      items.push(...(await this.toItems(product, stocks.get(product.product_id) ?? [], language)));
    }
    return {
      items,
      nextCursor:
        products.length < SHOPER_MAX_PAGE_SIZE ? null : products[products.length - 1].product_id,
    };
  }

  private async toItems(
    product: ShoperProduct,
    stocks: readonly ShoperStock[],
    language: string
  ): Promise<ShopProductListItem[]> {
    const productId = product.product_id;
    const { variants, base } = partitionSellableShoperStocks(stocks);
    const isSimple = base === null && variants.length <= 1;
    const item = {
      externalProductId: productId,
      externalParentProductId: null,
      externalVariantId: product.stock?.stock_id ?? null,
      name: pickShoperTranslation(product.translations, language)?.name ?? '',
      variantName: null,
      sku: product.code || null,
      barcode: product.ean || null,
      url: null,
    };
    if (isSimple) {
      return [item];
    }
    return Promise.all(
      variants.map(async (stock) => ({
        ...item,
        externalProductId: `${productId}:${stock.stock_id}`,
        externalParentProductId: productId,
        externalVariantId: stock.stock_id,
        variantName: await this.nameOf(stock, language),
        sku: stock.code || null,
        barcode: stock.ean || null,
      }))
    );
  }

  private async nameOf(stock: ShoperStock, language: string): Promise<string | null> {
    const pairs = shoperStockOptionPairs(stock.options);
    if (pairs === 'malformed') {
      return null;
    }
    const entries = new Map<string, ShoperOptionEntry | null>();
    for (const [optionId] of pairs) {
      entries.set(optionId, await this.options.get(optionId));
    }
    const { attributes } = resolveShoperVariantAttributes(stock.options, entries, language);
    return attributes === null ? null : Object.values(attributes).join(', ');
  }
}
