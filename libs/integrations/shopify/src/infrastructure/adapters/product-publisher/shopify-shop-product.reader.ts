/**
 * Shopify Shop Product Reader (#4729)
 *
 * The products a Shopify store already has, for `ShopProductLister`. The ids are the ones
 * the publisher reports: product id plus variant id for a product without options, and
 * the variant id with its parent product for one with options.
 *
 * The position is Shopify's own cursor over products sorted by id. It names the last
 * product, so a product added or deleted meanwhile moves no other one. This is a plain
 * connection read, not a search, which lags writes by seconds.
 *
 * @module libs/integrations/shopify/src/infrastructure/adapters/product-publisher
 */
import type { ShopProductListItem, ShopProductPage } from '@openlinker/core/listings';

import { shopifyStoreHandle } from '../../../domain/policies/shopify-config.policy';
import { fromShopifyGid } from '../../../domain/policies/shopify-gid.policy';
import type { ShopifyGraphqlClient } from '../../http/shopify-graphql-client';
import { ShopifyBatchSizer } from '../../readers/shopify-cost-backoff';

const PRODUCTS_PER_PAGE = 10;
const VARIANTS_PER_PAGE = 50;

const VARIANTS = `nodes { id title sku barcode } pageInfo { hasNextPage endCursor }`;

const SHOP_PRODUCTS_QUERY = `query OlShopProducts($first: Int!, $after: String) {
  products(first: $first, after: $after, sortKey: ID) {
    nodes {
      id title isGiftCard hasOnlyDefaultVariant
      variants(first: ${VARIANTS_PER_PAGE}) { ${VARIANTS} }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const MORE_VARIANTS_QUERY = `query OlShopProductVariants($id: ID!, $after: String) {
  product(id: $id) { variants(first: ${VARIANTS_PER_PAGE}, after: $after) { ${VARIANTS} } }
}`;

interface Page<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

interface VariantNode {
  id: string;
  title: string;
  sku: string | null;
  barcode: string | null;
}

interface ProductNode {
  id: string;
  title: string;
  isGiftCard: boolean;
  hasOnlyDefaultVariant: boolean;
  variants: Page<VariantNode>;
}

export class ShopifyShopProductReader {
  private readonly batch = new ShopifyBatchSizer(PRODUCTS_PER_PAGE);

  constructor(
    private readonly client: ShopifyGraphqlClient,
    private readonly storeDomain: string
  ) {}

  async readPage(cursor: string | null): Promise<ShopProductPage> {
    const { products } = await this.batch.run((first) =>
      this.client.query<{ products: Page<ProductNode> }>(SHOP_PRODUCTS_QUERY, {
        first,
        after: cursor,
      })
    );
    const items: ShopProductListItem[] = [];
    for (const product of products.nodes) {
      if (!product.isGiftCard) {
        const variants = await this.readAllVariants(product);
        items.push(...variants.map((variant) => this.toItem(product, variant)));
      }
    }
    return { items, nextCursor: nextOf(products) };
  }

  private toItem(product: ProductNode, variant: VariantNode): ShopProductListItem {
    const productId = fromShopifyGid(product.id);
    const variantId = fromShopifyGid(variant.id);
    const ids = product.hasOnlyDefaultVariant
      ? {
          externalProductId: productId,
          externalParentProductId: null,
          externalVariantId: variantId,
          variantName: null,
        }
      : {
          externalProductId: variantId,
          externalParentProductId: productId,
          externalVariantId: null,
          variantName: variant.title,
        };
    return {
      ...ids,
      name: product.title,
      sku: variant.sku || null,
      barcode: variant.barcode || null,
      url: `https://admin.shopify.com/store/${shopifyStoreHandle(this.storeDomain)}/products/${productId}`,
    };
  }

  private async readAllVariants({ id, variants }: ProductNode): Promise<VariantNode[]> {
    const all = [...variants.nodes];
    for (let after = nextOf(variants); after !== null; ) {
      const { product } = await this.client.query<{
        product: { variants: Page<VariantNode> } | null;
      }>(MORE_VARIANTS_QUERY, { id, after });
      // Deleted between two reads.
      if (product === null) {
        return [];
      }
      all.push(...product.variants.nodes);
      after = nextOf(product.variants);
    }
    return all;
  }
}

function nextOf({ pageInfo }: Page<unknown>): string | null {
  return pageInfo.hasNextPage ? pageInfo.endCursor : null;
}
