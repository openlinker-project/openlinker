/**
 * Shoper Product Publisher Adapter (#3712)
 *
 * Implements `ShopProductManagerPort` (registry capability `ProductPublisher`):
 * creates a product on a Shoper shop, or updates the one already mapped, so a
 * re-publish never duplicates it.
 *
 *   - create: `POST /products`, which answers the bare product id;
 *   - update: `PUT /products/:id` with a partial body (the id comes from the
 *     `ShopProduct` mapping `ProductPublishExecutionService` resolved first).
 *
 * Verified live against a Shoper shop (see
 * `docs/plans/implementation-plan-shoper-product-publisher.md`).
 *
 * Refusals are explicit and actionable rather than defaulted:
 *   - a multi-variant product is refused. Shoper models variants as extra
 *     `product-stocks` rows keyed by option ids that must already exist in the
 *     shop, and creating them was not verified;
 *   - a create with no category is refused, because Shoper requires `category_id`
 *     (category provisioning is a separate capability);
 *   - a create with no title is refused;
 *   - a code another shop product already carries is refused naming that
 *     product (`shoper_duplicate_code`), not adopted: the WooCommerce
 *     publisher's duplicate-SKU precedent;
 *   - whatever else Shoper rejects (invalid EAN, unknown category) is
 *     surfaced with the shop's own words.
 *
 * It also implements `CategoryProvisioner` (#3713): the category path of the
 * master product is mirrored onto the shop, creating whatever is missing. Shoper
 * accepts a duplicate name under one parent and an unknown parent id, so the
 * lookup before every create is the whole of the idempotency, and after a create
 * the directory is read again so two publishes that raced settle on the same
 * (lowest-id) node.
 *
 * After the write the product is read back once, to report its default
 * `stock_id` as `externalVariantId`: Shoper order lines name the stock, not the
 * product, so that is the id an order for this product will carry.
 *
 * It also implements `ShopCategoryBrowser`, so the shop's existing tree reaches
 * the destination taxonomy projection the publish category picker reads (#1979,
 * #2085). The sync job browses one parent at a time against ONE adapter
 * instance, while Shoper can only answer the whole directory (tree + every page
 * of names), so the joined directory is read once per instance and every browse
 * is a filter over it. A category this instance provisions drops that memo, so a
 * later browse never hides what was just created.
 *
 * And `ShopProductStatusReader` (#1845): the live visibility of a published
 * product, read as the inverse of how `publishProduct` writes it.
 *
 * And `ShopAttributeReader` (#1835): the shop's attributes and the predefined
 * values of a select attribute, for the attribute picker. A publish sends the
 * command's `parameters` as Shoper attribute values (`ShoperAttributePlanner`):
 * a parameter whose `id` is a Shoper attribute id is linked by id, any other is
 * matched by attribute name, and one Shoper would refuse (an unknown option) or
 * silently drop (a group not bound to the product's category) is not sent and
 * comes back as a warning naming it.
 *
 * It also implements `ShopProductVisibilityWriter` (#3962): a product deleted at
 * the master is taken off sale by switching its translation's `active` flag off.
 *
 * Fields the command carries but this adapter does not publish come back as
 * `warnings`. Transient failures (429, 408, 5xx, network) propagate untouched so
 * the worker retries the job.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/product-publisher
 * @implements {ShopProductManagerPort}
 */
import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import {
  ProductPublishRejectedException,
  SHOP_PUBLICATION_STATUS,
  type CategoryProvisioner,
  type DescriptionFormat,
  type ProvisionCategoryCommand,
  type ProvisionCategoryResult,
  type PublishProductCommand,
  type PublishProductResult,
  type SetShopProductVisibilityCommand,
  type ShopAttribute,
  type ShopAttributeReader,
  type ShopAttributeTerm,
  type ShopCategory,
  type ShopCategoryBrowser,
  type ShopProductManagerPort,
  type ShopProductStatusReadResult,
  type ShopProductStatusReader,
  type ShopProductVisibilityWriter,
  type ShopVariantGroupPublisher,
  type ShopPublicationStatus,
  type PublishProductStatus,
} from '@openlinker/core/listings';
import type { Category } from '@openlinker/core/products';
import { Logger } from '@openlinker/shared/logging';

import { ShoperApiError } from '../../../domain/exceptions/shoper-api.error';
import { ShoperNetworkError } from '../../../domain/exceptions/shoper-network.error';
import type { ShoperAttribute, ShoperProduct } from '../../../domain/types/shoper-api.types';
import type {
  ShoperCategoryWriteBody,
  ShoperImageWriteBody,
  ShoperPublishedProduct,
  ShoperProductWriteBody,
  ShoperPublishedProductRead,
  ShoperVisibilityWriteBody,
} from '../../../domain/types/shoper-product-write.types';
import { formatShoperVariantId, parseShoperShopId } from '../../../domain/policies/shoper-variant-id.policy';
import type { ShoperVariantStockRead } from '../../../domain/types/shoper-variant-write.types';
import { SHOPER_ADAPTER_KEY } from '../../../shoper.constants';
import type { ShoperHttpClient } from '../../http/shoper-http-client';
import { fetchAllShoperRows, fetchShoperPage, SHOPER_MAX_PAGE_SIZE } from '../../http/shoper-pagination';
import { mapShoperAttributeTerms, mapShoperAttributes } from '../../mappers/shoper-attribute.mapper';
import {
  findShoperCategoryChild,
  joinShoperCategories,
  selectShoperCategoryChildren,
} from '../../mappers/shoper-category.mapper';
import { mapShoperProductPublicationStatus } from '../../mappers/shoper-product-status.mapper';
import { ShoperCategoryReader } from '../../readers/shoper-category.reader';
import { readShoperId } from '../../mappers/shoper-product-attributes.mapper';
import {
  buildShoperProductBody,
  parseShoperCategoryIds,
  planShoperImageUploads,
} from '../../mappers/shoper-product-write.mapper';
import type { ShoperMapContext } from '../../mappers/shoper-product.mapper';
import { readShoperActiveFlag } from '../../mappers/shoper-variant-write.mapper';
import { ShoperOptionTableProvider } from '../../shop-context/shoper-option-table.provider';
import type { ShoperShopContextProvider } from '../../shop-context/shoper-shop-context.provider';
import { ShoperAttributePlanner } from './shoper-attribute-planner';
import { SHOPER_DESCRIPTION_FORMAT } from './shoper-description-format';
import { ShoperOptionWriteGuard } from './shoper-option-write.guard';
import { reasonOf, shoperPublishRefusal, toShoperPublishError } from './shoper-publish-errors';
import { ShoperVariantGroupWriter } from './shoper-variant-group.writer';
import { ShoperVariantOptionResolver } from './shoper-variant-option.resolver';

const PRODUCTS_PATH = '/products';

const CATEGORIES_PATH = '/categories';
const IMAGES_PATH = '/product-images';
const ATTRIBUTES_PATH = '/attributes';

const STOCKS_PATH = '/product-stocks';

/**
 * What a publish reports as the state after the call: the shop's own visibility
 * when it was kept (`keepShopState`) or set, else the requested state.
 */
function statusOf(active: 0 | 1 | null, requested: PublishProductStatus): PublishProductStatus {
  if (active === null) {
    return requested;
  }
  return active === 1 ? 'published' : 'draft';
}

/** Collaborators the factory passes; each has a default, so the adapter also works on its own. */
export interface ShoperProductPublisherDeps {
  /** Reads option values; one per adapter bag. */
  readonly optionTable?: ShoperOptionTableProvider;
  /** Serialises option creates per shop; without it there is only the re-read after a create. */
  readonly optionWriteGuard?: ShoperOptionWriteGuard;
  /** Tells a variant row OpenLinker already maps to another variant from a retry of this one. */
  readonly identifierMapping?: IdentifierMappingPort;
}

/** Whether Shoper already holds an image for the product; `main_image` is `null` when it holds none. */
function hasMainImage(product: ShoperPublishedProduct): boolean {
  return product.main_image !== null && product.main_image !== undefined;
}

export class ShoperProductPublisherAdapter
  implements
    ShopProductManagerPort,
    CategoryProvisioner,
    ShopCategoryBrowser,
    ShopProductStatusReader,
    ShopAttributeReader,
    ShopProductVisibilityWriter,
    ShopVariantGroupPublisher
{
  private readonly logger = new Logger(ShoperProductPublisherAdapter.name);
  private readonly categoryReader: ShoperCategoryReader;
  private readonly attributePlanner: ShoperAttributePlanner;
  private readonly variantWriter: ShoperVariantGroupWriter;
  /**
   * The joined directory `browseCategories` filters, memoised as a PROMISE so
   * concurrent browses share one read. A failure is dropped from the memo, so
   * the next browse retries instead of replaying the rejection.
   */
  private browseDirectory: Promise<Category[]> | null = null;

  constructor(
    private readonly client: ShoperHttpClient,
    private readonly shopContext: ShoperShopContextProvider,
    private readonly connection: Connection,
    deps: ShoperProductPublisherDeps = {},
  ) {
    this.categoryReader = new ShoperCategoryReader(client);
    this.attributePlanner = new ShoperAttributePlanner(client);
    const resolver = new ShoperVariantOptionResolver(
      client,
      deps.optionTable ?? new ShoperOptionTableProvider(client),
      deps.optionWriteGuard ?? new ShoperOptionWriteGuard(undefined, `shoper:variant-options-write:${connection.id}`),
      this.adapterKey(),
      connection.id,
    );
    this.variantWriter = new ShoperVariantGroupWriter(
      client,
      resolver,
      deps.identifierMapping,
      connection,
      this.adapterKey(),
    );
  }

  getDescriptionFormat(): DescriptionFormat {
    return SHOPER_DESCRIPTION_FORMAT;
  }

  /** Shoper publishes the variants of a product as one product with a choice (#4731). */
  publishesVariantGroups(): boolean {
    return true;
  }

  async publishProduct(cmd: PublishProductCommand): Promise<PublishProductResult> {
    const hasId = cmd.externalProductId != null && cmd.externalProductId !== '';
    const ref = parseShoperShopId(cmd.externalProductId);
    if (hasId && ref === null) {
      throw this.refuse(
        'shoper_product_id_invalid',
        `The Shoper product linked to this variant (${String(cmd.externalProductId)}) is not a Shoper id. ` +
          'Remove the link and publish again.',
      );
    }
    // A grouped variant with no record yet, or already a variant row, is written as one;
    // one mapped to a product of its own (published before it had siblings) stays that.
    if (cmd.variantGroup !== undefined && (!hasId || ref?.stockId !== undefined)) {
      return this.publishVariant(cmd);
    }
    if (ref?.stockId !== undefined) {
      // A variant of a product with choices that is now the product's only variant: it
      // stays a row of its product rather than becoming a second product.
      return this.publishLoneVariant(cmd, { productId: ref.productId, stockId: ref.stockId });
    }

    const isUpsert = hasId;
    this.assertCategories(cmd, isUpsert);
    if (!isUpsert && (cmd.content?.title ?? '').trim().length === 0) {
      throw this.refuse('shoper_name_required', 'Shoper needs a product name to create a product.');
    }

    const context = await this.publishContext(cmd);
    const { body, warnings } = buildShoperProductBody(cmd, context);
    if (cmd.variantGroup !== undefined) {
      // Published as a product of its own before its siblings existed.
      warnings.push(
        'This variant was published to Shoper as a separate product before, so it stays one: moving it under ' +
          "the product with choices would change its address. To make it a choice, delete it in Shoper and " +
          'publish again.',
      );
    }
    await this.addAttributes(cmd, body, warnings, isUpsert ? String(cmd.externalProductId) : null);

    // keepShopState (#4710): an existing product keeps its stock and its visibility.
    // The visibility is read and sent back, so the result does not depend on how
    // Shoper treats a flag left out of an update.
    let keptActive: 0 | 1 | null = null;
    const keep = isUpsert && cmd.keepShopState === true;
    if (keep) {
      if (body.stock !== undefined) {
        delete body.stock.stock;
      }
      keptActive = await this.readActive(String(cmd.externalProductId), context.language);
      const translation = body.translations[context.language];
      if (keptActive === null) {
        delete translation.active;
      } else {
        translation.active = keptActive;
      }
    }
    this.logger.debug(
      `Publishing variant=${cmd.internalVariantId} connection=${this.connection.id} ` +
        `mode=${isUpsert ? 'upsert' : 'create'} status=${cmd.status}`,
    );

    const externalProductId = isUpsert
      ? await this.update(String(cmd.externalProductId), body, cmd.sku)
      : await this.create(body, cmd.sku);

    // Everything below runs after the product exists, and is never allowed to
    // throw: the caller persists the product mapping only once this method
    // returns, so a failure here would make the job retry into a SECOND product.
    const published = await this.readPublished(externalProductId);
    const externalVariantId = this.defaultStockIdOf(published, externalProductId);
    warnings.push(...(await this.publishImages(externalProductId, cmd, isUpsert, published, false)));

    return {
      externalProductId,
      status: keep ? statusOf(keptActive, cmd.status) : cmd.status,
      ...(externalVariantId === undefined ? {} : { externalVariantId }),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * One variant of a product with choices (#4731): the parent product and the
   * variant's stock row are written by `ShoperVariantGroupWriter`; this method adds
   * the content, the attributes and, for a new product, the images.
   */
  private async publishVariant(cmd: PublishProductCommand): Promise<PublishProductResult> {
    if (cmd.destinationCategoryIds.length > 0 && parseShoperCategoryIds(cmd.destinationCategoryIds) === null) {
      throw this.refuse(
        'shoper_category_invalid',
        `The destination category is not a Shoper category id: ${cmd.destinationCategoryIds.join(', ')}.`,
      );
    }
    const context = await this.publishContext(cmd);
    const { body, warnings } = buildShoperProductBody(cmd, context);
    delete body.stock;
    const knownParent =
      parseShoperShopId(cmd.variantGroup?.externalParentProductId)?.productId ??
      parseShoperShopId(cmd.externalProductId)?.productId ??
      null;
    await this.addAttributes(cmd, body, warnings, knownParent);

    this.logger.debug(
      `Publishing variant=${cmd.internalVariantId} of group=${cmd.variantGroup?.groupId} ` +
        `connection=${this.connection.id} parent=${knownParent ?? 'new'} status=${cmd.status}`,
    );
    const written = await this.variantWriter.write(cmd, context, body);
    warnings.push(...written.warnings);

    // After the writes: never throws (see `publishProduct`).
    const published = await this.readPublished(written.productId);
    warnings.push(...(await this.publishImages(written.productId, cmd, !written.productCreated, published, true)));

    return {
      externalProductId: formatShoperVariantId(written.productId, written.stockId),
      externalParentProductId: written.productId,
      externalVariantId: written.stockId,
      status: statusOf(written.active, cmd.status),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /** A variant row that lost its siblings: its row and its product's content are updated, its choice kept. */
  private async publishLoneVariant(
    cmd: PublishProductCommand,
    ref: { productId: string; stockId: string },
  ): Promise<PublishProductResult> {
    this.assertCategories(cmd, true);
    const context = await this.publishContext(cmd);
    const { body, warnings } = buildShoperProductBody(cmd, context);
    delete body.stock;
    await this.addAttributes(cmd, body, warnings, ref.productId);
    const written = await this.variantWriter.writeLoneVariant(cmd, context, body, ref);
    warnings.push(...written.warnings);
    return {
      externalProductId: formatShoperVariantId(written.productId, written.stockId),
      externalVariantId: written.stockId,
      status: statusOf(written.active, cmd.status),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /** The shop language and currency a publish needs, refused when the shop cannot answer them. */
  private async publishContext(cmd: PublishProductCommand): Promise<ShoperMapContext> {
    const context = await this.shopContext.get();
    if (context.language.length === 0) {
      throw this.refuse(
        'shoper_language_unknown',
        "The shop did not report a default language, so the product's texts cannot be addressed.",
      );
    }
    if (context.currency !== null && cmd.price.currency.toUpperCase() !== context.currency.toUpperCase()) {
      // Writing the amount as is would put a wrong price on the storefront, so refuse.
      throw this.refuse(
        'shoper_currency_mismatch',
        `The price is in ${cmd.price.currency} but the shop's currency is ${context.currency}; ` +
          'convert the price before publishing.',
      );
    }
    return context;
  }

  private async addAttributes(
    cmd: PublishProductCommand,
    body: ShoperProductWriteBody,
    warnings: string[],
    productIdToRead: string | null,
  ): Promise<void> {
    if ((cmd.parameters?.length ?? 0) === 0) {
      return;
    }
    const attributePlan = await this.attributePlanner.plan(
      cmd.parameters,
      await this.attributeCategoryOf(cmd, productIdToRead),
    );
    if (Object.keys(attributePlan.attributes).length > 0) {
      body.attributes = attributePlan.attributes;
    }
    warnings.push(...attributePlan.warnings);
  }

  /**
   * The product's current visibility in `language`, read before an update that must
   * keep it. A failure propagates: nothing has been written yet, so a retry is safe.
   */
  private async readActive(externalProductId: string, language: string): Promise<0 | 1 | null> {
    try {
      const { data } = await this.client.get<Pick<ShoperProduct, 'translations'> | null>(
        `${PRODUCTS_PATH}/${encodeURIComponent(externalProductId)}`,
      );
      return readShoperActiveFlag(data?.translations?.[language]?.active);
    } catch (error) {
      throw this.toPublishError(error, externalProductId);
    }
  }

  /**
   * The main category the product will sit in after this write, which decides
   * whether Shoper keeps an attribute. It is the command's first destination
   * category when it names one (that becomes `category_id`); an update that
   * names none leaves the shop's category as it is, so that one is read.
   *
   * The read happens before the write, so a failure may propagate: nothing has
   * been written yet, and a retry is safe. A 404 is the stale mapping core
   * repairs, exactly as it would be on the write itself.
   */
  private async attributeCategoryOf(
    cmd: PublishProductCommand,
    externalProductId: string | null,
  ): Promise<number | null> {
    const ids = parseShoperCategoryIds(cmd.destinationCategoryIds);
    if (ids !== null && ids.length > 0) {
      return ids[0] ?? null;
    }
    if (externalProductId === null) {
      return null;
    }
    try {
      const { data } = await this.client.get<Pick<ShoperProduct, 'category_id'> | null>(
        `${PRODUCTS_PATH}/${encodeURIComponent(externalProductId)}`,
      );
      const categoryId = readShoperId(data?.category_id);
      return categoryId === null ? null : Number(categoryId);
    } catch (error) {
      throw this.toPublishError(error, externalProductId);
    }
  }

  /**
   * One read of the product as Shoper now holds it, shared by the stock-id
   * lookup and the image check. A failure is returned rather than thrown (see
   * the call).
   */
  private async readPublished(externalProductId: string): Promise<ShoperPublishedProductRead> {
    if (!/^\d+$/.test(externalProductId)) {
      return { ok: false, error: new Error('the product id is not a Shoper id') };
    }
    try {
      const { data } = await this.client.get<ShoperPublishedProduct>(
        `${PRODUCTS_PATH}/${encodeURIComponent(externalProductId)}`,
      );
      return { ok: true, product: data };
    } catch (error) {
      return { ok: false, error };
    }
  }

  /**
   * The id an order line for this product will carry: Shoper keys order lines
   * by `stock_id`, and for a single-variant product that is the default stock,
   * which Shoper creates together with the product. Absent when it cannot be
   * read; only order matching is lost then, so it is logged, never a failure.
   */
  private defaultStockIdOf(published: ShoperPublishedProductRead, externalProductId: string): string | undefined {
    const raw = published.ok ? published.product.stock?.stock_id : undefined;
    const stockId = raw === undefined || raw === null ? '' : String(raw);
    if (/^\d+$/.test(stockId)) {
      return stockId;
    }
    const reason = published.ok ? 'Shoper reported no stock for it' : reasonOf(published.error);
    this.logger.warn(
      `Could not read the stock id of Shoper product ${externalProductId} (connection ${this.connection.id}): ` +
        `${reason}. Orders for it will not be matched to the published variant until it is published again.`,
    );
    return undefined;
  }

  /**
   * Sends the command's images, in order, after the product exists. Shoper fetches
   * each from its URL; the first becomes the main image.
   *
   * Images are only added to a product that has none: a re-publish would
   * otherwise append the same pictures again, and Shoper offers no way to tell
   * which of its images came from which URL. A product that already carries
   * images keeps them. Known limit: if an earlier publish uploaded only some of the
   * images (the first succeeded, a later one failed), the product now has a main
   * image and the missing ones are NOT added on a re-publish. Every failure is a
   * warning, never an error (see the call).
   */
  private async publishImages(
    externalProductId: string,
    cmd: PublishProductCommand,
    isUpsert: boolean,
    published: ShoperPublishedProductRead,
    quietWhenPresent: boolean,
  ): Promise<string[]> {
    if (!/^\d+$/.test(externalProductId)) {
      return ['Product images were not sent: the product id is not a Shoper id.'];
    }
    const plan = planShoperImageUploads(cmd);
    const warnings = [...plan.skipped];
    if (plan.urls.length === 0) {
      return warnings;
    }

    if (isUpsert) {
      if (!published.ok) {
        warnings.push(
          `Product images were not sent: the shop's current images could not be read (${reasonOf(published.error)}).`,
        );
        return warnings;
      }
      if (hasMainImage(published.product)) {
        // Every variant of a product with choices publishes the same gallery; only the
        // first one sends it, so for the others this is the expected case, not news.
        if (!quietWhenPresent) {
          warnings.push('The product already has images in Shoper, so they were left as they are.');
        }
        return warnings;
      }
    }

    const alt = cmd.content?.title?.trim();
    for (const url of plan.urls) {
      const body: ShoperImageWriteBody = {
        product_id: Number(externalProductId),
        url,
        ...(alt !== undefined && alt.length > 0 ? { name: alt } : {}),
      };
      try {
        await this.client.post<unknown>(IMAGES_PATH, body);
      } catch (error) {
        warnings.push(`Shoper did not take the image ${url}: ${reasonOf(error)}`);
      }
    }
    return warnings;
  }

  /**
   * The live visibility of a product this connection published, for the
   * steady-state shop-status reconcile (#1845). The mapping is the inverse of
   * the write (`mapShoperProductPublicationStatus`). Only Shoper's own "no such
   * resource" 404 reads as `removed`: a bare 404 from something in front of the
   * shop must never stale a listing. Every other failure propagates so the job
   * retries, and so does an answer that carries no readable visibility, which
   * is not guessed into either state.
   *
   * A variant of a product with choices (`{productId}:{stockId}`, #4731) is read
   * through `getShopVariationStatus`.
   */
  async getShopProductStatus(externalProductId: string): Promise<ShopProductStatusReadResult> {
    const ref = parseShoperShopId(externalProductId);
    if (ref?.stockId !== undefined) {
      return this.getShopVariationStatus(ref.productId, externalProductId);
    }
    return { publicationStatus: await this.readProductStatus(ref?.productId ?? externalProductId) };
  }

  /**
   * The live state of one variant (#4731): `removed` when its stock row or its
   * product is gone (Shoper's own 404), or the row now belongs to another product;
   * `unpublished` when the row was switched off, since OpenLinker switches on every
   * row it writes; otherwise the product's visibility.
   */
  async getShopVariationStatus(
    externalParentProductId: string,
    externalVariationId: string,
  ): Promise<ShopProductStatusReadResult> {
    const ref = parseShoperShopId(externalVariationId);
    const stockId = ref?.stockId ?? externalVariationId;
    let row: ShoperVariantStockRead | null;
    try {
      ({ data: row } = await this.client.get<ShoperVariantStockRead | null>(
        `${STOCKS_PATH}/${encodeURIComponent(stockId)}`,
      ));
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        return { publicationStatus: SHOP_PUBLICATION_STATUS.Removed };
      }
      throw error;
    }
    const parentId = parseShoperShopId(externalParentProductId)?.productId ?? externalParentProductId;
    if (row !== null && String(row.product_id) !== parentId) {
      return { publicationStatus: SHOP_PUBLICATION_STATUS.Removed };
    }
    const productStatus = await this.readProductStatus(parentId);
    if (productStatus === SHOP_PUBLICATION_STATUS.Published && readShoperActiveFlag(row?.active) === 0) {
      return { publicationStatus: SHOP_PUBLICATION_STATUS.Unpublished };
    }
    return { publicationStatus: productStatus };
  }

  private async readProductStatus(productId: string): Promise<ShopPublicationStatus> {
    // An empty body is possible on a misbehaving answer; it reads as unreadable below.
    let product: Pick<ShoperProduct, 'translations'> | null;
    try {
      ({ data: product } = await this.client.get<Pick<ShoperProduct, 'translations'> | null>(
        `${PRODUCTS_PATH}/${encodeURIComponent(productId)}`,
      ));
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        return SHOP_PUBLICATION_STATUS.Removed;
      }
      throw error;
    }

    const { language } = await this.shopContext.get();
    const publicationStatus = mapShoperProductPublicationStatus(product?.translations, language);
    if (publicationStatus === null) {
      throw new ShoperNetworkError(
        `Shoper product ${productId} reports no readable visibility for language ` +
          `"${language}" (connection ${this.connection.id})`,
      );
    }
    return publicationStatus;
  }

  /**
   * Visibility-only write (#3962, `ShopProductVisibilityWriter`): a partial
   * `PUT /products/:id` carrying ONLY `translations.<lang>.active`, in the shop
   * default language the publisher writes the flag in. Shoper accepts any
   * subset on an update, so name, price, stock and categories stay untouched.
   *
   * Inactive rather than deleted, so the product, its history and its mapping
   * survive and the operator can put it back on sale.
   */
  async setShopProductVisibility(cmd: SetShopProductVisibilityCommand): Promise<void> {
    // A variant id (`{productId}:{stockId}`) names its product: a shop hides a whole product.
    const productId = parseShoperShopId(cmd.externalProductId)?.productId ?? cmd.externalProductId;
    const { language } = await this.shopContext.get();
    if (language.length === 0) {
      throw this.refuse(
        'shoper_language_unknown',
        "The shop did not report a default language, so the product's visibility cannot be addressed.",
      );
    }

    const body: ShoperVisibilityWriteBody = {
      translations: { [language]: { active: cmd.visible ? 1 : 0 } },
    };
    this.logger.debug(
      `Setting visibility=${cmd.visible ? 'active' : 'inactive'} for product=${productId} ` +
        `connection=${this.connection.id}`,
    );

    try {
      await this.client.put(`${PRODUCTS_PATH}/${encodeURIComponent(productId)}`, body);
    } catch (error) {
      throw this.toPublishError(error, cmd.externalProductId);
    }
  }

  /**
   * The shop's product attributes, for the structured attribute picker (#1835).
   * See `shoper-attribute.mapper.ts` for how Shoper's attribute model maps onto
   * the neutral one. A picked attribute comes back on publish as a parameter
   * whose `id` is the attribute id and whose `valuesIds` are option ids.
   */
  async listAttributes(): Promise<ShopAttribute[]> {
    const rows = await fetchAllShoperRows<ShoperAttribute>(this.client, ATTRIBUTES_PATH, {
      order: 'attribute_id ASC',
    });
    return mapShoperAttributes(rows);
  }

  /**
   * The predefined values of one attribute. They are embedded in the attribute
   * itself, so this is one `GET /attributes/:id`. A text-field or checkbox
   * attribute has none. A failure (an unknown id included) propagates.
   */
  async listAttributeTerms(attributeId: string): Promise<ShopAttributeTerm[]> {
    const { data } = await this.client.get<ShoperAttribute | null>(
      `${ATTRIBUTES_PATH}/${encodeURIComponent(attributeId)}`,
    );
    return mapShoperAttributeTerms(data);
  }

  async provisionCategory(cmd: ProvisionCategoryCommand): Promise<ProvisionCategoryResult> {
    if (cmd.path.length === 0) {
      throw this.refuse('shoper_category_path_empty', 'There is no category path to create on Shoper.');
    }
    const { language } = await this.shopContext.get();
    if (language.length === 0) {
      throw this.refuse(
        'shoper_language_unknown',
        'The shop did not report a default language, so a category name cannot be addressed.',
      );
    }

    // Every name is checked before anything is created: a path refused halfway
    // would leave its first nodes behind in the shop.
    const names = cmd.path.map((node) => node.name.trim());
    if (names.some((name) => name.length === 0)) {
      throw this.refuse('shoper_category_name_required', 'A category on the path has no name.');
    }

    let directory = await this.readCategories(language);
    let parentId: string | null = null;
    const createdPath: string[] = [];

    for (const name of names) {
      let id = findShoperCategoryChild(directory, parentId, name);
      if (id === null) {
        const createdId = await this.createCategory(parentId, name, language);
        // Shoper does not refuse a duplicate name, so a publish racing this one may
        // have created the same node. Looking again and taking the lowest id makes
        // both settle on one; the loser's empty twin is left for the operator.
        directory = await this.readCategories(language);
        id = findShoperCategoryChild(directory, parentId, name) ?? createdId;
        if (id === createdId) {
          createdPath.push(createdId);
        } else {
          this.logger.warn(
            `Shoper category "${name}" was created concurrently (connection ${this.connection.id}); ` +
              `using ${id}, ${createdId} is an unused duplicate`,
          );
        }
      }
      parentId = id;
    }

    if (parentId === null) {
      throw this.refuse('shoper_category_path_empty', 'There is no category path to create on Shoper.');
    }
    return {
      destinationCategoryId: parentId,
      ...(createdPath.length > 0 ? { createdPath } : {}),
    };
  }

  /**
   * The shop's categories directly under `parentId` (omitted = the root level).
   * Every Shoper category is a valid placement, so there is no leaf flag.
   *
   * Names are read in the shop's default language, the one the publisher writes
   * category names in; a category with no name there falls back to any language
   * that has one (`joinShoperCategories`). Unlike provisioning, an unreported
   * default language is not refused: a read invents nothing, and the fallback
   * still names every category truthfully.
   */
  async browseCategories(parentId?: string): Promise<ShopCategory[]> {
    return selectShoperCategoryChildren(await this.loadBrowseDirectory(), parentId);
  }

  private loadBrowseDirectory(): Promise<Category[]> {
    if (this.browseDirectory === null) {
      this.browseDirectory = this.shopContext
        .get()
        .then(({ language }) => this.readCategories(language))
        .catch((error: unknown) => {
          this.browseDirectory = null;
          throw error;
        });
    }
    return this.browseDirectory;
  }

  private async readCategories(language: string): Promise<Category[]> {
    const raw = await this.categoryReader.read();
    return joinShoperCategories(raw.list, raw.tree, language).categories;
  }

  private async createCategory(parentId: string | null, name: string, language: string): Promise<string> {
    const body: ShoperCategoryWriteBody = {
      parent_id: parentId === null ? 0 : Number(parentId),
      translations: { [language]: { name, active: 1 } },
    };
    const { data } = await this.client.post<unknown>(CATEGORIES_PATH, body);
    // Dropped even when the answer below is unreadable: the category may exist now.
    this.browseDirectory = null;
    const id = String(data);
    if (!/^\d+$/.test(id)) {
      // Refused, not retried as a network fault: the answer was readable, just not an id.
      // A later publish is still safe, because the lookup before every create finds
      // the category if Shoper did create it.
      throw this.refuse(
        'shoper_category_create_answer_unreadable',
        'Shoper answered a category create without a category id. The category may have been created; publish again.',
      );
    }
    return id;
  }

  private async create(body: unknown, sku: string | undefined): Promise<string> {
    try {
      const { data } = await this.client.post<unknown>(PRODUCTS_PATH, body);
      const id = String(data);
      if (!/^\d+$/.test(id)) {
        // The product may already exist, so a retry would create a second one: refuse
        // (terminal) and let the operator check the shop.
        throw this.refuse(
          'shoper_create_answer_unreadable',
          'Shoper answered a product create without a product id. The product may have been created: ' +
            'check the shop before publishing again.',
        );
      }
      return id;
    } catch (error) {
      throw (await this.toDuplicateCodeRefusal(error, null, sku)) ?? this.toPublishError(error, null);
    }
  }

  private async update(externalProductId: string, body: unknown, sku: string | undefined): Promise<string> {
    try {
      await this.client.put(`${PRODUCTS_PATH}/${encodeURIComponent(externalProductId)}`, body);
      return externalProductId;
    } catch (error) {
      throw (
        (await this.toDuplicateCodeRefusal(error, externalProductId, sku)) ??
        this.toPublishError(error, externalProductId)
      );
    }
  }

  /**
   * A write refused because ANOTHER product in the shop already carries this
   * code, turned into a refusal that names that product, or `null` when the
   * failure is something else.
   *
   * Refused rather than adopted, following the WooCommerce publisher, which
   * refuses a duplicate SKU (`product_invalid_sku`) as a terminal rejection and
   * never links the product it collided with: an existing product with the same
   * code may be the operator's own, unrelated listing, and silently taking it
   * over would overwrite it on every later publish.
   *
   * The duplicate is established by looking the code up, not by parsing
   * Shoper's message, whose wording is the shop's to change. Only a product
   * whose code is exactly this one counts, so an unhonoured filter (a page of
   * unrelated products) can never be read as a collision.
   */
  private async toDuplicateCodeRefusal(
    error: unknown,
    externalProductId: string | null,
    sku: string | undefined,
  ): Promise<ProductPublishRejectedException | null> {
    const code = sku?.trim() ?? '';
    if (!(error instanceof ShoperApiError) || error.statusCode !== 400 || code.length === 0) {
      return null;
    }
    const holders = (await this.findProductIdsByCode(code)).filter((id) => id !== externalProductId);
    if (holders.length === 0) {
      return null;
    }
    const named = holders.length === 1 ? `product ${holders[0]}` : `products ${holders.join(', ')}`;
    return new ProductPublishRejectedException(this.adapterKey(), error.statusCode, [
      {
        code: 'shoper_duplicate_code',
        message:
          `Shoper already has a product with the code "${code}" (${named}). A product code must be unique in ` +
          `a Shoper shop, so this product was not ${externalProductId === null ? 'created' : 'updated'}. ` +
          `Change this variant's SKU, or change or remove the code on Shoper ${named}, then publish again. ` +
          `Shoper said: ${error.message}`,
      },
    ]);
  }

  /** Ids of the shop products whose code is exactly `code`; empty when the lookup fails. */
  private async findProductIdsByCode(code: string): Promise<string[]> {
    try {
      const page = await fetchShoperPage<Pick<ShoperProduct, 'product_id' | 'code'>>(this.client, PRODUCTS_PATH, {
        page: 1,
        limit: SHOPER_MAX_PAGE_SIZE,
        // `code` is not a filterable field on /products (Shoper answers 404 "Resource not
        // found"); the product code lives on the default stock, so it filters as `stock.code`.
        query: { filters: JSON.stringify({ 'stock.code': code }) },
      });
      return page.items
        .filter((row) => typeof row.code === 'string' && row.code.trim() === code)
        .map((row) => String(row.product_id))
        .filter((id) => /^\d+$/.test(id));
    } catch (error) {
      // Only the wording of the refusal depends on this; the shop's own rejection still surfaces.
      this.logger.warn(
        `Could not look up which Shoper product holds code "${code}" (connection ${this.connection.id}): ` +
          reasonOf(error),
      );
      return [];
    }
  }

  private assertCategories(cmd: PublishProductCommand, isUpsert: boolean): void {
    if (cmd.destinationCategoryIds.length === 0) {
      if (!isUpsert) {
        throw this.refuse(
          'shoper_category_required',
          'Shoper needs a category to create a product. Choose a destination category for this publish.',
        );
      }
      return;
    }
    if (parseShoperCategoryIds(cmd.destinationCategoryIds) === null) {
      throw this.refuse(
        'shoper_category_invalid',
        'The destination category is not a Shoper category id: ' +
          `${cmd.destinationCategoryIds.join(', ')}.`,
      );
    }
  }

  private refuse(code: string, message: string): ProductPublishRejectedException {
    return shoperPublishRefusal(this.adapterKey(), code, message);
  }

  private toPublishError(error: unknown, externalProductId: string | null): unknown {
    return toShoperPublishError(error, externalProductId, this.adapterKey());
  }

  private adapterKey(): string {
    return this.connection.adapterKey ?? SHOPER_ADAPTER_KEY;
  }
}
