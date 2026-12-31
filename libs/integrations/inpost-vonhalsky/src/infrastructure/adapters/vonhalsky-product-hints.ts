/**
 * InPost Von Halsky Product Hints
 *
 * Looks up products in the InPost catalog with `GET /offers/hint`, one EAN per
 * call. InPost attaches a new offer to a known product by its EAN and has no
 * field for a product id. So a match never names a product card: it only says
 * which category InPost uses.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import {
  CatalogProductNotFoundException,
  type BatchCategoryByEanInput,
  type CatalogProduct,
  type CatalogProductMatchResult,
  type EanMatchResult,
} from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { isSameVonHalskyEan } from '../../domain/policies/vonhalsky-ean.policy';
import { readJsonObject, readJsonText } from '../../domain/policies/vonhalsky-json.policy';
import { mapVonHalskyRecords } from '../../domain/policies/vonhalsky-page.policy';
import {
  VONHALSKY_BRAND_PARAMETER_ID,
  VONHALSKY_MPN_PARAMETER_ID,
} from '../../domain/types/vonhalsky-category.types';
import {
  vonHalskyOrganizationPath,
  type IVonHalskyHttpClient,
} from '../http/vonhalsky-http-client.interface';

const HINT_LIMIT = 30;
const PARALLEL_LOOKUPS = 3;

interface Hint {
  readonly product: CatalogProduct;
  readonly categoryId: string | null;
}

export class VonHalskyProductHints {
  private readonly logger = new Logger(VonHalskyProductHints.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
  ) {}

  /** A failed lookup is `unavailable`, never `no-match`: InPost did not answer. */
  async matchCategories({ items }: BatchCategoryByEanInput): Promise<Map<string, EanMatchResult>> {
    const variantsByEan = new Map<string, string[]>();
    const results = new Map<string, EanMatchResult>();
    for (const { variantId, ean } of items) {
      const code = ean?.trim() ?? '';
      if (code.length === 0) {
        results.set(variantId, { kind: 'no-ean' });
      } else {
        variantsByEan.set(code, [...(variantsByEan.get(code) ?? []), variantId]);
      }
    }
    const queue = [...variantsByEan];
    const work = async (): Promise<void> => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        const [ean, variantIds] = next;
        const result = await this.matchCategory(ean);
        variantIds.forEach((variantId) => results.set(variantId, result));
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_LOOKUPS }, work));
    return results;
  }

  async findProducts(barcode: string): Promise<CatalogProductMatchResult> {
    const hints = await this.read(barcode.trim());
    if (hints.length === 0) {
      return { kind: 'no_match' };
    }
    return hints.length === 1
      ? { kind: 'unique', product: hints[0].product }
      : { kind: 'ambiguous', products: hints.map(({ product: { id, name, ean } }) => ({ id, name, ean })) };
  }

  /** InPost has no read by product id, so the id that this class gives out starts with the EAN. */
  async getProduct(productId: string): Promise<CatalogProduct> {
    const ean = productId.split(':', 1)[0];
    const hint = (await this.read(ean)).find(({ product }) => product.id === productId);
    if (hint === undefined) {
      throw new CatalogProductNotFoundException(productId);
    }
    return hint.product;
  }

  private async matchCategory(ean: string): Promise<EanMatchResult> {
    let hints: Hint[];
    try {
      hints = await this.read(ean);
    } catch (error) {
      this.logger.warn(
        `The InPost product lookup failed [connectionId=${this.connectionId}]: ${(error as Error).message}`,
      );
      return { kind: 'unavailable' };
    }
    const names = new Map<string, string>();
    for (const { categoryId, product } of hints) {
      if (categoryId !== null && !names.has(categoryId)) {
        names.set(categoryId, product.name);
      }
    }
    const candidates = [...names].map(([allegroCategoryId, name]) => ({
      allegroCategoryId,
      productCardId: '',
      name,
    }));
    if (candidates.length === 0) {
      return { kind: 'no-match' };
    }
    return candidates.length === 1
      ? { kind: 'matched', allegroCategoryId: candidates[0].allegroCategoryId, productCardId: '' }
      : { kind: 'multi-match', candidates };
  }

  private async read(ean: string): Promise<Hint[]> {
    let answer: unknown;
    try {
      answer = await this.client.get(vonHalskyOrganizationPath(this.organizationId, '/offers/hint'), {
        ean,
        limit: HINT_LIMIT,
        offset: 0,
      });
    } catch (error) {
      if (error instanceof VonHalskyApiException && error.statusCode === 404) {
        return [];
      }
      throw error;
    }
    return mapVonHalskyRecords(answer, (row) => row).records.flatMap((row) => {
      const hint = toHint(ean, row);
      return hint === null ? [] : [hint];
    });
  }
}

/** Null for a product with another EAN, or one without an id or a name. */
function toHint(ean: string, row: unknown): Hint | null {
  const product = readJsonObject(readJsonObject(row)?.product);
  const id = readJsonText(product?.productId);
  const name = readJsonText(product?.name);
  const productEan = readJsonText(product?.ean);
  if (id === null || name === null || (productEan !== null && !isSameVonHalskyEan(productEan, ean))) {
    return null;
  }
  const description = readJsonText(product?.description);
  const attributes = Array.isArray(product?.attributes) ? (product.attributes as unknown[]) : [];
  return {
    categoryId: readJsonText(product?.categoryId),
    product: {
      id: `${ean}:${id}`,
      name,
      ean,
      ...(description === null ? {} : { description }),
      parameters: [
        ...toFieldParameter(VONHALSKY_BRAND_PARAMETER_ID, 'Marka', product?.brand),
        ...toFieldParameter(
          VONHALSKY_MPN_PARAMETER_ID,
          'Numer producenta (MPN)',
          product?.manufacturerProductNumber,
        ),
        ...attributes.flatMap((entry) => {
          const attribute = readJsonObject(entry);
          const parameterId = readJsonText(attribute?.id);
          const values = (Array.isArray(attribute?.values) ? (attribute.values as unknown[]) : [])
            .map(readJsonText)
            .filter((value): value is string => value !== null);
          // The hint does not name its attributes. The id is what a form joins on.
          return parameterId === null || values.length === 0
            ? []
            : [{ parameterId, name: parameterId, valueStrings: values }];
        }),
      ],
    },
  };
}

function toFieldParameter(
  parameterId: string,
  name: string,
  value: unknown,
): CatalogProduct['parameters'] {
  const text = readJsonText(value);
  return text === null ? [] : [{ parameterId, name, valueStrings: [text] }];
}
