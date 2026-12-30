/**
 * PrestaShop Shop Product Reader (#4729)
 *
 * The products a PrestaShop shop already has, for `ShopProductLister`. The position is
 * the last product id, so a product added or deleted meanwhile moves no other one.
 *
 * Ids: a product without combinations is its product id. A combination is
 * `{productId}:{combinationId}`, because the two kinds of id count separately and can be
 * the same number; the combination id alone is what an order line carries.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { ShopProductListItem, ShopProductPage } from '@openlinker/core/listings';

import { PrestashopOrFilterIgnoredException } from '../../../domain/exceptions/prestashop-or-filter-ignored.exception';
import {
  PRESTASHOP_UNNARROWED_MAX_ROWS,
  readAllPrestashopResourcePages,
} from '../../http/prestashop-paged-read';
import type { IPrestashopWebserviceClient } from '../../http/prestashop-webservice.client.interface';
import { PrestashopProductMapper } from '../../mappers/prestashop-product.mapper';
import type { PrestashopCombination } from '../../mappers/prestashop.mapper.interface';
import { PrestashopAttributeResolver } from '../../provisioners/prestashop-attribute.resolver';

const PAGE_SIZE = 50;

interface ProductRow {
  id: string | number;
  name?: unknown;
  reference?: string;
  ean13?: string;
}

export class PrestashopShopProductReader {
  private readonly storefront: string;
  private readonly languageId: number;
  private readonly mapper: PrestashopProductMapper;
  private readonly optionNames = new PrestashopAttributeResolver();

  constructor(
    private readonly client: IPrestashopWebserviceClient,
    private readonly connection: Connection
  ) {
    const { baseUrl, storefrontBaseUrl, langId } = connection.config as {
      baseUrl?: string;
      storefrontBaseUrl?: string;
      langId?: number;
    };
    this.storefront = (storefrontBaseUrl || baseUrl || '').replace(/\/+$/, '');
    this.languageId = langId ?? 1;
    this.mapper = new PrestashopProductMapper({ storefrontBaseUrl: this.storefront });
  }

  async readPage(cursor: string | null): Promise<ShopProductPage> {
    const products = await this.client.listResources<ProductRow>(
      'products',
      { idAfter: Number(cursor ?? 0), sort: ['id_ASC'], display: '[id,name,reference,ean13]' },
      PAGE_SIZE
    );
    if (products.length === 0) {
      return { items: [], nextCursor: null };
    }
    const combinations = await this.readCombinations(products.map(({ id }) => String(id)));
    const names = combinations.size > 0 ? await this.readOptionNames() : null;

    return {
      items: products.flatMap((product) => {
        const own = combinations.get(String(product.id));
        return own === undefined
          ? [this.toItem(product)]
          : own.map((combination) => this.toChoice(product, combination, names));
      }),
      nextCursor: products.length < PAGE_SIZE ? null : String(products[products.length - 1].id),
    };
  }

  private toItem(product: ProductRow): ShopProductListItem {
    const id = String(product.id);
    return {
      externalProductId: id,
      externalParentProductId: null,
      externalVariantId: null,
      name: this.mapper.localizeField(product.name, this.languageId) ?? '',
      variantName: null,
      sku: product.reference || null,
      barcode: product.ean13 || null,
      url: `${this.storefront}/index.php?controller=product&id_product=${id}`,
    };
  }

  private toChoice(
    product: ProductRow,
    combination: PrestashopCombination,
    names: OptionNames | null
  ): ShopProductListItem {
    const item = this.toItem(product);
    const combinationId = String(combination.id);
    const { attributes } = this.mapper.mapVariant(
      combination,
      item.externalProductId,
      (id) => names?.get(id) ?? null
    );
    return {
      ...item,
      externalProductId: `${item.externalProductId}:${combinationId}`,
      externalParentProductId: item.externalProductId,
      externalVariantId: combinationId,
      variantName: Object.values(attributes ?? {}).join(', ') || null,
      sku: combination.reference || null,
      barcode: combination.ean13 || null,
      url: `${item.url}&id_product_attribute=${combinationId}`,
    };
  }

  private async readCombinations(
    productIds: string[]
  ): Promise<Map<string, PrestashopCombination[]>> {
    const rows = await readAllPrestashopResourcePages<PrestashopCombination>(
      this.client,
      'combinations',
      { custom: { id_product: productIds } },
      { connectionId: this.connection.id, maxRows: PRESTASHOP_UNNARROWED_MAX_ROWS }
    );
    const byProduct = new Map<string, PrestashopCombination[]>();
    for (const row of rows) {
      const productId = String(row.id_product);
      if (!productIds.includes(productId)) {
        throw new PrestashopOrFilterIgnoredException(
          this.connection.id,
          'combinations',
          'id_product',
          productIds,
          `it returned a combination of product ${productId}`
        );
      }
      byProduct.set(productId, [...(byProduct.get(productId) ?? []), row]);
    }
    return byProduct;
  }

  private readOptionNames(): Promise<OptionNames> {
    return this.optionNames.getOptionValueMap(
      this.connection.id,
      this.client,
      (field, languageId) => this.mapper.localizeField(field, languageId),
      this.languageId
    );
  }
}

type OptionNames = Awaited<ReturnType<PrestashopAttributeResolver['getOptionValueMap']>>;
