/**
 * WooCommerce Shop Product Reader (#4729)
 *
 * The products a WooCommerce shop already has, for `ShopProductLister`. The ids are the
 * ones the publisher reports: the product id of a simple product, and the variation id
 * with its parent for a variable one.
 *
 * WooCommerce pages by offset only. The cursor therefore holds the offset and the last
 * product id, and each page starts one row early: when that row is not the last product
 * read, something before it was deleted and the rows moved up, so the reader steps back
 * until it meets a product it knows. A new product has the highest id and moves nothing.
 *
 * WooCommerce answers a variation without a SKU with the SKU of its parent. That is not
 * a code of the variation, so it is dropped.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters/product-publisher
 */
import type { ShopProductListItem, ShopProductPage } from '@openlinker/core/listings';
import { decodeHtmlNoteText } from '@openlinker/core/orders';

import type { IWooCommerceHttpClient } from '../../http/woocommerce-http-client.interface';

const PRODUCTS_PATH = '/wp-json/wc/v3/products';
/** A variable product costs one more request, so a page stays small. */
const PAGE_SIZE = 25;
const VARIATIONS_PAGE_SIZE = 100;
/** The other types (grouped, external) are not sold with a stock of their own. */
const SELLABLE_TYPES = ['simple', 'variable'];

interface ProductRow {
  id: number;
  type?: string;
  name?: string;
  sku?: string;
  global_unique_id?: string;
  permalink?: string;
}

interface VariationRow extends Omit<ProductRow, 'type' | 'name'> {
  attributes?: { name: string; option: string }[];
}

export class WooCommerceShopProductReader {
  constructor(private readonly client: IWooCommerceHttpClient) {}

  async readPage(cursor: string | null): Promise<ShopProductPage> {
    const { offset, lastId } = parseCursor(cursor);
    const { rows, start } = await this.readUnseenRows(offset, lastId);

    const items: ShopProductListItem[] = [];
    for (const row of rows.filter(({ id }) => id > lastId)) {
      items.push(...(await this.toItems(row)));
    }
    if (rows.length < PAGE_SIZE) {
      return { items, nextCursor: null };
    }
    const nextLastId = Math.max(lastId, rows[rows.length - 1].id);
    return { items, nextCursor: `${start + rows.length}:${nextLastId}` };
  }

  private async readUnseenRows(
    offset: number,
    lastId: number
  ): Promise<{ rows: ProductRow[]; start: number }> {
    let start = Math.max(0, offset - 1);
    for (;;) {
      const rows = await this.client.get<ProductRow[]>(PRODUCTS_PATH, {
        per_page: PAGE_SIZE,
        offset: start,
        orderby: 'id',
        order: 'asc',
        _fields: 'id,type,name,sku,global_unique_id,permalink',
      });
      if (start === 0 || (rows.length > 0 && rows[0].id <= lastId)) {
        return { rows, start };
      }
      start = Math.max(0, start - PAGE_SIZE + 1);
    }
  }

  private async toItems(row: ProductRow): Promise<ShopProductListItem[]> {
    if (!SELLABLE_TYPES.includes(row.type ?? '')) {
      return [];
    }
    const product = {
      name: decodeHtmlNoteText(row.name ?? ''),
      variantName: null,
      externalProductId: String(row.id),
      externalParentProductId: null,
      externalVariantId: null,
      sku: row.sku || null,
      barcode: row.global_unique_id || null,
      url: row.permalink || null,
    };
    if (row.type !== 'variable') {
      return [product];
    }
    return (await this.readVariations(row.id)).map((variation) => ({
      ...product,
      externalProductId: String(variation.id),
      externalParentProductId: product.externalProductId,
      variantName: nameOf(variation),
      sku: variation.sku && variation.sku !== row.sku ? variation.sku : null,
      barcode: variation.global_unique_id || null,
      url: variation.permalink || product.url,
    }));
  }

  private async readVariations(productId: number): Promise<VariationRow[]> {
    const variations: VariationRow[] = [];
    for (let page = 1; ; page += 1) {
      const rows = await this.client.get<VariationRow[]>(
        `${PRODUCTS_PATH}/${productId}/variations`,
        {
          per_page: VARIATIONS_PAGE_SIZE,
          page,
          orderby: 'id',
          order: 'asc',
          _fields: 'id,sku,global_unique_id,permalink,attributes',
        }
      );
      variations.push(...rows);
      if (rows.length < VARIATIONS_PAGE_SIZE) {
        return variations;
      }
    }
  }
}

/** A variation that takes any value of an attribute has an empty option for it. */
function nameOf({ attributes }: VariationRow): string | null {
  const options = (attributes ?? [])
    .map(({ option }) => decodeHtmlNoteText(option))
    .filter(Boolean);
  return options.length > 0 ? options.join(', ') : null;
}

function parseCursor(cursor: string | null): { offset: number; lastId: number } {
  const [offset, lastId] = (cursor ?? '0:0').split(':').map(Number);
  if (!Number.isInteger(offset) || !Number.isInteger(lastId)) {
    throw new Error(`Unreadable WooCommerce product cursor: ${cursor ?? ''}`);
  }
  return { offset, lastId };
}
