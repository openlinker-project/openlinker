/**
 * PrestaShop Product Publisher Adapter (#1107)
 *
 * Implements `ShopProductManagerPort` (capability `'ProductPublisher'`) plus the
 * `CategoryProvisioner` sub-capability against the PrestaShop WebService XML API.
 * Pure transport: the core `ProductPublishExecutionService` owns identifier mapping
 * and record lifecycle — this adapter shapes the neutral `PublishProductCommand`
 * onto PrestaShop's `products` / `categories` / `stock_availables` resources and
 * maps failures back to the neutral `ProductPublishRejectedException`.
 *
 * Publish model (ADR-024 §1/§3): a product without variants publishes as one
 * simple product. The variants of a product publish as ONE product with a
 * `combinations` row for each variant (#4728). The first variant creates the
 * product, and each combination stores its price and weight as a difference to
 * it. PrestaShop numbers products and combinations separately, so a variant is
 * identified by `{productId}:{combinationId}`. A variant that is already a
 * product of its own in the shop stays one. Stock is set via the auto-created
 * `stock_availables` row after create/upsert — PS WS does not accept `quantity`
 * inline on the product body.
 *
 * An update reads the product first and writes its own values back under the
 * published ones, because a webservice PUT stores every field left out as empty
 * or 0. The OL variant id travels in `supplier_reference`, where a retry finds
 * a product whose mapping was never saved; `reference` holds the SKU.
 *
 * `ShopProductVisibilityWriter` (#3962) takes a product deleted at the master
 * off sale by flipping its `active` flag (read-modify-write, see
 * `setShopProductVisibility`).
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */
import { Logger } from '@openlinker/shared/logging';
import type { CachePort } from '@openlinker/shared/cache';
import type { FetchLike } from '@openlinker/shared/http';
import { readSendUnmappedAttributes, type Connection } from '@openlinker/core/identifier-mapping';
import {
  type DescriptionFormat,
  ProductPublishRejectedException,
  ProductPublishTargetNotFoundException,
  type CategoryProvisioner,
  type OfferParameter,
  type ProvisionCategoryCommand,
  type ProvisionCategoryResult,
  type PublishProductCommand,
  type PublishProductResult,
  type PublishProductStatus,
  type SetShopProductVisibilityCommand,
  type ShopProductManagerPort,
  type ShopProductVisibilityWriter,
  type ShopVariantGroupPublisher,
} from '@openlinker/core/listings';

import { PRESTASHOP_DESCRIPTION_FORMAT } from './prestashop-description-format';
import type { PrestashopTaxRateResolver } from '../../provisioners/prestashop-tax-rate.resolver';
import type { PrestashopSalesCountryResolver } from '../../provisioners/prestashop-sales-country.resolver';
import {
  PrestashopApiException,
  PrestashopResourceNotFoundException,
} from '@openlinker/integrations-prestashop';
import { PrestashopPermissionDeniedException } from '../../../domain/exceptions/prestashop-permission-denied.exception';
import {
  PRESTASHOP_ON_SALE_FIELDS,
  findReferenceProblem,
  isSearchableReference,
  storesGtin14,
  toPrestashopBarcode,
} from './prestashop-product-fields.policy';
import {
  formatPrestashopVariantId,
  formatShopDifference,
  isSameTaxRate,
  parsePrestashopShopId,
  type PrestashopShopId,
} from './prestashop-variant-group.policy';
import {
  langField,
  readAssociationIds,
  readColumn,
  readLangText,
  toWritableBody,
} from './prestashop-webservice-body';
import {
  findAcrossPrestashopResourcePages,
  readAllPrestashopResourcePages,
} from '../../http/prestashop-paged-read';

import type { IPrestashopWebserviceClient } from '../../http/prestashop-webservice.client.interface';
import type {
  PrestashopCategoryListItem,
  PrestashopCategoryResponse,
  PrestashopCombination,
  PrestashopCombinationListItem,
  PrestashopCombinationResponse,
  PrestashopFeatureAssociation,
  PrestashopFeatureListItem,
  PrestashopFeatureResponse,
  PrestashopFeatureValueListItem,
  PrestashopFeatureValueResponse,
  PrestashopLangField,
  PrestashopOptionListItem,
  PrestashopOptionResponse,
  PrestashopProductListItem,
  PrestashopProductResponse,
  PrestashopProductWriteBody,
  PrestashopShopProduct,
  PrestashopStockAvailableItem,
} from './prestashop-product-publish.types';

const DEFAULT_ADAPTER_KEY = 'prestashop.webservice.v1';

/**
 * Product fields the webservice reports but refuses on a PUT (no setter), plus
 * `position_in_category`, which IS writable but would move the product inside
 * its category: a visibility write must change visibility and nothing else.
 */
const PRODUCT_FIELDS_NOT_WRITTEN_BACK = [
  'manufacturer_name',
  'quantity',
  'position_in_category',
] as const;

/** An existing shop product and the values the shop has for it. */
interface PublishTarget {
  id: string;
  product: PrestashopShopProduct;
}

/** The net price of a variant and the tax-rule group and rate it was computed with (ADR-077). */
interface ShopPricing {
  netPrice: string;
  taxRulesGroupId?: string;
  /** Absent when the shop has taxes switched off. */
  tax?: { rate: number; countryId: number };
}

/** What a publish is checked for before it looks at the products of the shop. */
interface CheckedFields {
  sku: string | undefined;
  pricing: ShopPricing;
}

/** The shop record a SKU may already be on: the variant that is being published. */
interface SkuOwner {
  productId?: string;
  /** `null` for a variant that has no combination yet. Absent for a simple product. */
  combinationId?: string | null;
}

/** Photo URL to PrestaShop image id. */
type PhotoIds = Record<string, string>;

const PHOTO_IDS_TTL_SECONDS = 30 * 24 * 60 * 60;

export class PrestashopProductPublisherAdapter
  implements
    ShopProductManagerPort,
    CategoryProvisioner,
    ShopProductVisibilityWriter,
    ShopVariantGroupPublisher
{
  private readonly logger = new Logger(PrestashopProductPublisherAdapter.name);

  /**
   * PrestaShop accepts broad description HTML, so this is a permissive
   * declaration: flat allowlist, no content model, links keep `href`
   * (ADR-046).
   *
   * Provenance is worth stating because it differs from the other adapters.
   * Allegro's format is reconstructed from validator rejections and Erli's is
   * published; this one is inferred from PrestaShop's own OUTPUT. PrestaShop is
   * the ProductMaster whose TinyMCE editor produces the `<div class="rte"
   * style="…">`, `<span style="font-weight:700">` and `<table>` markup that
   * `sanitizeAllegroDescription` existed to strip - a shop that emits those
   * demonstrably stores them. The set below is therefore evidence-based for
   * what it ACCEPTS, and deliberately does not claim to be exhaustive.
   *
   * Erring permissive is the safe direction for a shop: PrestaShop applies its
   * own filtering server-side, so an over-broad declaration loses formatting
   * at the shop, whereas an over-narrow one destroys it here for every store.
   * Narrowing it needs a documented PrestaShop restriction to cite.
   */
  getDescriptionFormat(): DescriptionFormat {
    return PRESTASHOP_DESCRIPTION_FORMAT;
  }

  /** Variants become the combinations of one product (#4728). */
  publishesVariantGroups(): boolean {
    return true;
  }

  constructor(
    private readonly client: IPrestashopWebserviceClient,
    private readonly connection: Connection,
    // Connection-bound outbound transport (#1810) — used for the source
    // image fetch in uploadImages(), which bypasses the WS client entirely.
    // Deliberately left unbound to `globalThis.fetch` here (resolved lazily
    // at call time in uploadImages() instead) so a caller that patches
    // `globalThis.fetch` after construction — the existing spec's pattern —
    // still observes its own stub.
    private readonly fetchImpl?: FetchLike,
    // ADR-077: `cmd.price` is gross and PrestaShop's `price` field is net, so
    // the publisher needs the shop's own rate for the sales country. Optional
    // only so constructions that never publish (tests of other methods) stay
    // valid; without them `publishProduct` refuses rather than writing gross
    // into the net field.
    private readonly taxRateResolver?: PrestashopTaxRateResolver,
    private readonly salesCountryResolver?: PrestashopSalesCountryResolver,
    // Remembers which shop image came from which URL, so siblings that share a
    // photo do not upload it again. The shop itself cannot say.
    private readonly cache?: CachePort
  ) {}

  async publishProduct(cmd: PublishProductCommand): Promise<PublishProductResult> {
    // These refusals come first, so a refused variant costs no search and leaves nothing behind.
    const checked: CheckedFields = {
      sku: this.readSku(cmd),
      pricing: await this.resolveShopPricing(cmd),
    };
    const linked = parsePrestashopShopId(cmd.externalProductId);
    if (linked?.combinationId !== undefined) {
      return this.publishCombination(cmd, checked, linked);
    }
    const target = await this.findPublishTarget(cmd, linked);
    if (cmd.variantGroup === undefined) {
      return this.publishSimpleProduct(cmd, checked, target, []);
    }
    if (target === null && cmd.variantGroup.attributes.length > 0) {
      return this.publishCombination(cmd, checked, null);
    }
    return this.publishSeparateVariant(cmd, checked, target);
  }

  /**
   * A variant that is a product of its own: published that way before #4728, or
   * without an attribute a buyer could choose it by. Its axes travel as product
   * features, because core sends them only as choices of a group.
   */
  private async publishSeparateVariant(
    cmd: PublishProductCommand,
    checked: CheckedFields,
    target: PublishTarget | null
  ): Promise<PublishProductResult> {
    const warning =
      target !== null
        ? `variants: this variant is already a separate product in the shop (product ${target.id}), ` +
          `so OpenLinker updated it there. New variants of this product are grouped into one ` +
          `product with a choice.`
        : `variants: the catalogue has no attribute for this variant, for example a size or a ` +
          `colour, so OpenLinker published it as a separate product`;
    const sent = new Set((cmd.parameters ?? []).map((parameter) => parameter.id));
    const axes: OfferParameter[] = readSendUnmappedAttributes(this.connection.config)
      ? (cmd.variantGroup?.attributes ?? [])
          .filter(({ name }) => !sent.has(name))
          .map(({ name, value }) => ({ id: name, values: [value], section: 'product' }))
      : [];
    return this.publishSimpleProduct(
      { ...cmd, parameters: [...(cmd.parameters ?? []), ...axes] },
      checked,
      target,
      [warning]
    );
  }

  private async publishSimpleProduct(
    cmd: PublishProductCommand,
    { sku, pricing }: CheckedFields,
    target: PublishTarget | null,
    warnings: string[]
  ): Promise<PublishProductResult> {
    const languageId = this.languageIdOf(cmd);
    const isUpsert = cmd.externalProductId != null && cmd.externalProductId !== '';

    // A refused product leaves no feature behind.
    const reference = await this.resolveReference(
      cmd,
      sku,
      target === null
        ? null
        : { reference: target.product.reference, label: `product ${target.id}` },
      { productId: target?.id },
      languageId,
      warnings
    );
    const barcode = await this.resolveBarcode(cmd.barcode, 'product', warnings);
    const features = await this.provisionFeatures(cmd.parameters ?? [], languageId);

    // Only a linked product is the shop's own: one found by its retry key is what an
    // earlier attempt of this same publish created.
    const keepsState = cmd.keepShopState === true && isUpsert && target !== null;
    const body = this.buildProductBody(cmd, languageId, features, target, {
      active: keepsState ? this.shopActiveFlag(target.product) : this.activeFlag(cmd),
      ...(reference !== undefined ? { reference } : {}),
      ...(barcode !== undefined ? { ean13: barcode } : {}),
      ...(this.hasWeight(cmd) ? { weight: cmd.weight.toFixed(6) } : {}),
      // A linked product is found by its mapping, so its supplier reference stays the shop's.
      ...(isUpsert ? {} : { supplier_reference: cmd.internalVariantId }),
      // Net, computed from the gross catalogue price with the group written
      // next to it (ADR-077) - never the gross figure in PrestaShop's net field.
      price: pricing.netPrice,
      ...(pricing.taxRulesGroupId !== undefined
        ? { id_tax_rules_group: pricing.taxRulesGroupId }
        : {}),
    });

    this.logger.debug(
      `Publishing variant=${cmd.internalVariantId} connection=${this.connection.id} ` +
        `mode=${target !== null ? 'update' : 'create'} status=${cmd.status}`
    );

    let response: PrestashopProductResponse;
    try {
      response =
        target !== null
          ? await this.client.updateResource<PrestashopProductResponse>('products', target.id, {
              ...body,
              id: target.id,
            })
          : await this.client.createResource<PrestashopProductResponse>('products', body);
    } catch (err) {
      throw isUpsert
        ? this.toTargetError(err, String(cmd.externalProductId))
        : this.toPublishError(err);
    }

    const productId = String(response.id);
    if (!keepsState) await this.updateStock(productId, '0', cmd.stock, warnings);

    // Best-effort: per-image failures are warned, not fatal. PrestaShop adds an
    // uploaded photo to the ones it has, so a product that exists gets photos only
    // while it has none (#4710). Otherwise every update doubled the gallery.
    if (readAssociationIds(target?.product.associations?.images).length === 0) {
      await this.uploadImages(productId, cmd.content?.imageUrls ?? [], warnings);
    }

    return {
      externalProductId: productId,
      status: this.observedStatus(response),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * One variant of a product with a choice: the product its siblings share, and
   * a combination of its own.
   *
   * A new product stays hidden until its first combination exists, so a shop
   * whose key may not create combinations never shows a product without variants.
   */
  private async publishCombination(
    cmd: PublishProductCommand,
    { sku, pricing }: CheckedFields,
    linked: PrestashopShopId | null
  ): Promise<PublishProductResult> {
    const languageId = this.languageIdOf(cmd);
    const warnings: string[] = [];

    // Everything up to the option values only reads, so a refused variant leaves nothing behind.
    const parent = await this.findGroupParent(cmd, linked);
    const combinations = parent === null ? [] : await this.readCombinations(parent.id);
    const own = this.findOwnCombination(cmd, linked, combinations);
    const others = combinations.filter((combination) => combination !== own);
    const taxRulesGroupId = await this.resolveGroupTax(parent, others, pricing);
    const reference = await this.resolveReference(
      cmd,
      sku,
      own === null ? null : { reference: own.reference, label: `variant ${String(own.id)}` },
      { productId: parent?.id, combinationId: own === null ? null : String(own.id) },
      languageId,
      warnings
    );
    const barcode = await this.resolveBarcode(cmd.barcode, 'combination', warnings);

    const optionValueIds = await this.provisionOptionValues(cmd, languageId);
    this.assertChoiceIsFree(optionValueIds, others, parent, languageId);
    const features = await this.provisionFeatures(cmd.parameters ?? [], languageId);

    this.logger.debug(
      `Publishing variant=${cmd.internalVariantId} connection=${this.connection.id} ` +
        `product=${parent?.id ?? 'new'} combination=${own === null ? 'new' : String(own.id)} ` +
        `status=${cmd.status}`
    );

    const weight = this.hasWeight(cmd) ? cmd.weight : undefined;
    const groupKey =
      cmd.variantGroup !== undefined && !cmd.variantGroup.externalParentProductId
        ? { supplier_reference: cmd.variantGroup.groupId }
        : {};
    let productId: string;
    let base: { price: unknown; weight: unknown };
    if (parent === null) {
      base = { price: pricing.netPrice, weight: weight ?? 0 };
      productId = await this.createGroupParent(
        this.buildProductBody(cmd, languageId, features, null, {
          active: '0',
          product_type: 'combinations',
          price: pricing.netPrice,
          weight: (weight ?? 0).toFixed(6),
          ...groupKey,
          ...(taxRulesGroupId !== undefined ? { id_tax_rules_group: taxRulesGroupId } : {}),
        })
      );
    } else {
      productId = parent.id;
      base = { price: parent.product.price, weight: parent.product.weight };
    }

    const imageIds = await this.provisionVariantPhotos(cmd, productId, parent, own, warnings);
    const combinationId = await this.writeCombination(
      own,
      {
        id_product: productId,
        ...(reference !== undefined ? { reference } : {}),
        ...(barcode !== undefined ? { ean13: barcode } : {}),
        ...(linked === null ? { supplier_reference: cmd.internalVariantId } : {}),
        price: formatShopDifference(pricing.netPrice, base.price),
        ...(weight !== undefined ? { weight: formatShopDifference(weight, base.weight) } : {}),
        // PrestaShop allows one default combination, and every other one stores no flag.
        ...(combinations.length === 0 ? { default_on: '1' } : {}),
      },
      optionValueIds,
      imageIds
    );
    if (cmd.keepShopState !== true || linked === null) {
      await this.updateStock(productId, combinationId, cmd.stock, warnings);
    }

    // A product without a link is what an earlier attempt of this publish left hidden.
    const keepsVisibility =
      cmd.keepShopState === true &&
      (linked !== null || Boolean(cmd.variantGroup?.externalParentProductId));
    // The first combination becomes the default one of the product, so the values
    // read before it existed would clear that choice.
    const current =
      parent !== null && combinations.length > 0
        ? parent.product
        : await this.readProduct(productId);
    let response: PrestashopProductResponse;
    try {
      response = await this.client.updateResource<PrestashopProductResponse>(
        'products',
        productId,
        {
          ...this.buildProductBody(
            cmd,
            languageId,
            features,
            { id: productId, product: current },
            {
              active: keepsVisibility ? this.shopActiveFlag(current) : this.activeFlag(cmd),
              ...groupKey,
              ...(taxRulesGroupId !== undefined ? { id_tax_rules_group: taxRulesGroupId } : {}),
            }
          ),
          id: productId,
        }
      );
    } catch (err) {
      throw this.toPublishError(err);
    }

    return {
      externalProductId: formatPrestashopVariantId(productId, combinationId),
      externalParentProductId: productId,
      externalVariantId: combinationId,
      status: this.observedStatus(response),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * The product the variants of this group share, or `null` when this variant is
   * the first: the linked one, else one an earlier attempt created without its
   * mapping being saved.
   */
  private async findGroupParent(
    cmd: PublishProductCommand,
    linked: PrestashopShopId | null
  ): Promise<PublishTarget | null> {
    const parentId = cmd.variantGroup?.externalParentProductId || linked?.productId;
    if (parentId) {
      try {
        return {
          id: parentId,
          product: await this.client.getResource<PrestashopShopProduct>('products', parentId),
        };
      } catch (err) {
        // Core drops the mapping the error names, and only a mapped id can be dropped.
        throw this.toTargetError(
          err,
          cmd.variantGroup?.externalParentProductId ? parentId : String(cmd.externalProductId)
        );
      }
    }
    const groupId = cmd.variantGroup?.groupId;
    const orphan =
      groupId === undefined ? null : await this.findProductByColumn('supplier_reference', groupId);
    return orphan === null ? null : { id: String(orphan.id), product: orphan };
  }

  private async readCombinations(productId: string): Promise<PrestashopCombination[]> {
    try {
      const rows = await readAllPrestashopResourcePages<PrestashopCombination>(
        this.client,
        'combinations',
        { custom: { id_product: productId } },
        { connectionId: this.connection.id, detail: `variants of product ${productId}` }
      );
      return rows.filter((row) => String(row.id_product) === productId);
    } catch (err) {
      throw this.toPublishError(err);
    }
  }

  /** The combination of this variant: the linked one, else one an earlier attempt left. */
  private findOwnCombination(
    cmd: PublishProductCommand,
    linked: PrestashopShopId | null,
    combinations: readonly PrestashopCombination[]
  ): PrestashopCombination | null {
    if (linked === null) {
      return (
        combinations.find((row) => readColumn(row.supplier_reference) === cmd.internalVariantId) ??
        null
      );
    }
    const own = combinations.find((row) => String(row.id) === linked.combinationId);
    if (own === undefined) {
      throw new ProductPublishTargetNotFoundException(
        this.connection.adapterKey ?? DEFAULT_ADAPTER_KEY,
        String(cmd.externalProductId)
      );
    }
    return own;
  }

  /**
   * The tax-rule group of the shared product. PrestaShop keeps one for all
   * variants, so a variant with another rate is refused. Two groups that charge
   * the same rate are the same to a buyer, and the one in the shop stays.
   */
  private async resolveGroupTax(
    parent: PublishTarget | null,
    others: readonly PrestashopCombination[],
    pricing: ShopPricing
  ): Promise<string | undefined> {
    const current = readColumn(parent?.product.id_tax_rules_group);
    if (
      parent === null ||
      pricing.taxRulesGroupId === undefined ||
      pricing.tax === undefined ||
      current === pricing.taxRulesGroupId ||
      this.taxRateResolver === undefined
    ) {
      return pricing.taxRulesGroupId;
    }
    const shared = await this.taxRateResolver.resolveTaxRulesGroupRate(
      Number(current || 0),
      pricing.tax.countryId,
      this.connection.id,
      this.client
    );
    if (shared.kind === 'unknown' && shared.reason === 'transport') {
      throw new PrestashopApiException(
        `Could not read tax-rule group ${current}: ${shared.evidence}`,
        shared.statusCode
      );
    }
    if (shared.kind !== 'unknown' && isSameTaxRate(shared.rate, pricing.tax.rate)) return current;
    if (others.length === 0) return pricing.taxRulesGroupId;
    throw this.refuse(
      'VARIANT_TAX_RATE_CONFLICT',
      `This variant has a tax rate of ${this.percent(pricing.tax.rate)}%, and the other variants ` +
        `of product ${parent.id} in this shop have ` +
        `${shared.kind === 'unknown' ? 'another one' : `${this.percent(shared.rate)}%`}. ` +
        `PrestaShop keeps one tax rule for all variants of a product. Give all variants the same ` +
        `rate in the catalogue. If the rate of the whole product changed, change the tax rule of ` +
        `product ${parent.id} in PrestaShop. Then publish again.`
    );
  }

  /**
   * Two variants with the same choices cannot both be picked in the storefront,
   * and the webservice does not refuse the second one.
   */
  private assertChoiceIsFree(
    optionValueIds: readonly string[] | null,
    others: readonly PrestashopCombination[],
    parent: PublishTarget | null,
    languageId: string
  ): void {
    if (optionValueIds === null || parent === null) return;
    const wanted = [...optionValueIds].sort().join();
    const holder = others.find(
      (row) => readAssociationIds(row.associations?.product_option_values).sort().join() === wanted
    );
    if (holder === undefined) return;
    const sku = readColumn(holder.reference);
    throw this.refuse(
      'VARIANT_CHOICE_ALREADY_USED',
      `Variant ${String(holder.id)}${sku === '' ? '' : ` (SKU "${sku}")`} of ` +
        `${this.describeProduct(parent.id, parent.product.name, languageId)} already has the same ` +
        `choices as this variant, so a buyer could not tell them apart. Change the attributes of ` +
        `one of them in the catalogue, or delete that variant in PrestaShop, then publish again.`
    );
  }

  private async createGroupParent(body: PrestashopProductWriteBody): Promise<string> {
    try {
      const created = await this.client.createResource<PrestashopProductResponse>('products', body);
      return String(created.id);
    } catch (err) {
      throw this.toPublishError(err);
    }
  }

  private async readProduct(productId: string): Promise<PrestashopShopProduct> {
    try {
      return await this.client.getResource<PrestashopShopProduct>('products', productId);
    } catch (err) {
      throw this.toPublishError(err);
    }
  }

  /**
   * Create or update a combination. A PUT stores every field left out as empty,
   * so an update starts from the values the shop has. PrestaShop drops the photos
   * of a combination when its option values are written, so the two go together.
   */
  private async writeCombination(
    own: PrestashopCombination | null,
    fields: Record<string, unknown>,
    optionValueIds: readonly string[] | null,
    newImageIds: readonly string[]
  ): Promise<string> {
    const shopImageIds = readAssociationIds(own?.associations?.images);
    const shopValueIds = readAssociationIds(own?.associations?.product_option_values);
    const imageIds = newImageIds.length > 0 ? newImageIds : shopImageIds;
    const writesValues =
      optionValueIds !== null &&
      (own === null || [...optionValueIds].sort().join() !== shopValueIds.sort().join());
    const associations = {
      ...(writesValues
        ? { product_option_values: { product_option_value: optionValueIds.map((id) => ({ id })) } }
        : {}),
      ...(imageIds.length > 0 && (writesValues || newImageIds.length > 0)
        ? { images: { image: imageIds.map((id) => ({ id })) } }
        : {}),
    };
    const body = {
      ...(own === null ? { minimal_quantity: '1' } : toWritableBody(own)),
      ...fields,
      ...(Object.keys(associations).length > 0 ? { associations } : {}),
    };
    try {
      const response =
        own === null
          ? await this.client.createResource<PrestashopCombinationResponse>('combinations', body)
          : await this.client.updateResource<PrestashopCombinationResponse>(
              'combinations',
              String(own.id),
              { ...body, id: String(own.id) }
            );
      return String(response.id);
    } catch (err) {
      throw this.toPublishError(err);
    }
  }

  /**
   * The option values of this variant, creating the attribute groups and values
   * the shop does not have. `null` when the variant is no longer one of several,
   * so its combination keeps the values it has.
   */
  private async provisionOptionValues(
    cmd: PublishProductCommand,
    languageId: string
  ): Promise<string[] | null> {
    const attributes = cmd.variantGroup?.attributes ?? [];
    if (attributes.length === 0) return null;
    const ids: string[] = [];
    try {
      for (const { name, value } of attributes) {
        const group =
          (await this.findByLangText<PrestashopOptionListItem>(
            'product_options',
            {},
            languageId,
            name,
            (row) => row.name
          )) ??
          (await this.client.createResource<PrestashopOptionResponse>('product_options', {
            name: langField(name, languageId),
            public_name: langField(name, languageId),
            group_type: 'select',
            is_color_group: '0',
          }));
        const groupId = String(group.id);
        const option =
          (await this.findByLangText<PrestashopOptionListItem>(
            'product_option_values',
            { id_attribute_group: groupId },
            languageId,
            value,
            (row) => row.name
          )) ??
          (await this.client.createResource<PrestashopOptionResponse>('product_option_values', {
            id_attribute_group: groupId,
            name: langField(value, languageId),
          }));
        ids.push(String(option.id));
      }
    } catch (err) {
      throw this.toPublishError(err);
    }
    return ids;
  }

  /**
   * Upload the photos the shared product and this variant need, and answer the
   * image ids to show for the variant. Empty leaves the variant as it is.
   *
   * A combination without photos shows the whole gallery, so only photos that
   * belong to the variant itself are assigned to it. A product or a combination
   * that has photos keeps them (#4710).
   */
  private async provisionVariantPhotos(
    cmd: PublishProductCommand,
    productId: string,
    parent: PublishTarget | null,
    own: PrestashopCombination | null,
    warnings: string[]
  ): Promise<string[]> {
    const shopImageIds = readAssociationIds(parent?.product.associations?.images);
    const gallery = shopImageIds.length === 0 ? cmd.content?.imageUrls ?? [] : [];
    // Without `imageUrls` the operator picked the photos, and they apply to the variant too.
    const ofVariant =
      cmd.variantGroup === undefined || readAssociationIds(own?.associations?.images).length > 0
        ? []
        : cmd.variantGroup.imageUrls === undefined
          ? cmd.content?.imageUrls ?? []
          : cmd.variantGroup.ownImageUrls ?? [];
    if (gallery.length === 0 && ofVariant.length === 0) return [];

    const remembered = await this.readPhotoIds(productId);
    const known: PhotoIds = Object.fromEntries(
      Object.entries(remembered).filter(([, id]) => shopImageIds.includes(id))
    );
    const missing = [...new Set([...gallery, ...ofVariant])].filter((url) => !(url in known));
    if (missing.length > 0) {
      Object.assign(known, await this.uploadImages(productId, missing, warnings));
      await this.writePhotoIds(productId, known);
    }
    return [...new Set(ofVariant)].flatMap((url) => (url in known ? [known[url]] : []));
  }

  private photoIdsKey(productId: string): string {
    return `prestashop:${this.connection.id}:published-photos:${productId}`;
  }

  /** A cache that fails only costs a second upload of a shared photo. */
  private async readPhotoIds(productId: string): Promise<PhotoIds> {
    try {
      return (await this.cache?.get<PhotoIds>(this.photoIdsKey(productId))) ?? {};
    } catch (err) {
      this.logger.warn(
        `Could not read the photo ids of product ${productId}: ${(err as Error).message}`
      );
      return {};
    }
  }

  private async writePhotoIds(productId: string, ids: PhotoIds): Promise<void> {
    try {
      await this.cache?.set(this.photoIdsKey(productId), ids, PHOTO_IDS_TTL_SECONDS);
    } catch (err) {
      this.logger.warn(
        `Could not save the photo ids of product ${productId}: ${(err as Error).message}`
      );
    }
  }

  private languageIdOf(cmd: PublishProductCommand): string {
    return String(
      cmd.platformParams?.languageId ?? (this.connection.config?.langId as number | undefined) ?? 1
    );
  }

  private activeFlag(cmd: PublishProductCommand): '0' | '1' {
    return cmd.status === 'published' ? '1' : '0';
  }

  /** The visibility the shop has, for a publish that leaves it to the seller (`keepShopState`). */
  private shopActiveFlag(product: PrestashopShopProduct): '0' | '1' {
    return readColumn(product.active) === '1' ? '1' : '0';
  }

  /** The state after the call: PrestaShop echoes back what it stored. */
  private observedStatus(response: PrestashopProductResponse): PublishProductStatus {
    return String(response.active) === '1' ? 'published' : 'draft';
  }

  private hasWeight(cmd: PublishProductCommand): cmd is PublishProductCommand & { weight: number } {
    return cmd.weight !== undefined && Number.isFinite(cmd.weight) && cmd.weight >= 0;
  }

  /**
   * The shop product a published listing belongs to (#4774): a combination
   * `{productId}:{combinationId}` belongs to its product, a bare product id is
   * its own. Lets the stale pause hide a variant that is a product of its own
   * next to the grouped product it was not merged into.
   */
  shopProductOfListing(externalListingId: string): string {
    return parsePrestashopShopId(externalListingId)?.productId ?? externalListingId;
  }

  /**
   * Visibility-only write (#3962, `ShopProductVisibilityWriter`): set the
   * product's `active` flag and nothing else.
   *
   * The webservice PUT replaces the whole resource, so the product is read and
   * written back with only `active` changed. Three adjustments keep that
   * round trip from changing anything else: multi-language fields are turned
   * from the JSON read shape into the XML write shape (sent as read they would
   * overwrite the names and descriptions), `associations` are left out so the
   * shop keeps its own categories, images and stock rows untouched, and the
   * fields the webservice refuses on a PUT are dropped.
   *
   * Inactive rather than deleted, so the product, its history and its mapping
   * survive and the operator can put it back on sale.
   */
  async setShopProductVisibility(cmd: SetShopProductVisibilityCommand): Promise<void> {
    // PrestaShop hides a whole product, never one of its variants.
    const productId =
      parsePrestashopShopId(cmd.externalProductId)?.productId ?? cmd.externalProductId;
    let product: Record<string, unknown>;
    try {
      product = await this.client.getResource<Record<string, unknown>>('products', productId);
    } catch (err) {
      throw this.toTargetError(err, cmd.externalProductId);
    }

    const active = cmd.visible ? '1' : '0';
    if (String(product.active) === active) {
      // Already in the requested state: skip the full-body write rather than
      // risk it for nothing.
      return;
    }

    this.logger.debug(
      `Setting active=${active} for product=${productId} connection=${this.connection.id}`
    );

    try {
      await this.client.updateResource('products', productId, {
        ...toWritableBody(product, PRODUCT_FIELDS_NOT_WRITTEN_BACK),
        id: productId,
        active,
      });
    } catch (err) {
      throw this.toTargetError(err, cmd.externalProductId);
    }
  }

  /** A product gone shop-side is a stale mapping; everything else maps like a publish. */
  private toTargetError(error: unknown, productId: string): unknown {
    if (
      error instanceof PrestashopResourceNotFoundException ||
      (error instanceof PrestashopApiException && error.statusCode === 404)
    ) {
      return new ProductPublishTargetNotFoundException(
        this.connection.adapterKey ?? DEFAULT_ADAPTER_KEY,
        productId
      );
    }
    return this.toPublishError(error);
  }

  async provisionCategory(cmd: ProvisionCategoryCommand): Promise<ProvisionCategoryResult> {
    const languageId = String((this.connection.config?.langId as number | undefined) ?? 1);
    // PS category tree: id 1 = Root (hidden), id 2 = Home (first visible level).
    // Creating under id_parent='0' is not a valid PS parent and may be rejected or
    // land outside the visible tree. Default to Home (2); operators with a custom
    // root can set connection.config.rootCategoryId to override.
    let parentId = String(
      (this.connection.config?.rootCategoryId as number | string | undefined) ?? 2
    );
    const createdPath: string[] = [];

    for (const node of cmd.path) {
      // The name match is decided here, never by the shop. `name` is multilang, and
      // PS filters multilang columns unevenly across versions: a filter it does not
      // honour comes back as an empty page, which this resolve-or-create loop would
      // read as "absent" and answer by creating a second copy of a category that
      // already exists. `id_parent` is a plain column, so it narrows the scan to
      // this one level exactly (#2616).
      const match = await this.findByLangText<PrestashopCategoryListItem>(
        'categories',
        { id_parent: parentId },
        languageId,
        node.name,
        (row) => row.name
      );

      if (match) {
        parentId = String(match.id);
        continue;
      }

      const created = await this.client.createResource<PrestashopCategoryResponse>('categories', {
        name: langField(node.name, languageId),
        id_parent: parentId,
        link_rewrite: langField(this.slugify(node.name), languageId),
        active: '1',
      });

      parentId = String(created.id);
      createdPath.push(parentId);
    }

    return {
      destinationCategoryId: parentId,
      ...(createdPath.length > 0 ? { createdPath } : {}),
    };
  }

  /**
   * The net price and tax-rule group to write (ADR-077).
   *
   * `cmd.price` is what a buyer pays; PrestaShop stores the tax-excluded price
   * and adds the product's tax group on top. So the net is `gross / (1 + rate)`
   * at 6 decimals - the precision the order path pins with, enough for
   * PrestaShop to land back on the exact gross - and the group is written
   * explicitly, so the rate it adds is the one the net was computed with.
   *
   * The group is the operator's `platformParams.id_tax_rules_group` when set
   * (it must charge the catalogue rate, if one is known), otherwise the active
   * group whose rule for the sales country charges `cmd.taxRate`. Exemption
   * codes (`zw`, `np`, `oo`) map to PrestaShop's "No tax" group. A shop with
   * taxes switched off stores the gross figure as is.
   *
   * Every unresolvable case is a terminal refusal (status 0) naming the fix: a
   * guess here either taxes the buyer twice or not at all. A failed read of
   * the shop's tax setup is NOT a refusal - it propagates, so the job retries.
   */
  private async resolveShopPricing(cmd: PublishProductCommand): Promise<ShopPricing> {
    const gross = cmd.price.amount;
    if (!this.taxRateResolver || !this.salesCountryResolver) {
      throw this.refuse(
        'TAX_SETUP_UNAVAILABLE',
        'This PrestaShop connection cannot read the shop tax setup, so the price a buyer pays ' +
          'cannot be turned into the tax-excluded price PrestaShop stores.'
      );
    }
    const configured = this.connection.config?.['salesCountryIso2'];
    const country = await this.salesCountryResolver.resolve(
      this.connection.id,
      typeof configured === 'string' && configured.trim().length > 0 ? configured : undefined,
      this.client
    );
    if (country === null) {
      throw this.refuse(
        'SALES_COUNTRY_UNRESOLVED',
        'No sales country is known for this shop. Set "salesCountryIso2" on the connection ' +
          '(for example PL) so OpenLinker knows which tax rate the price includes.'
      );
    }
    const operatorGroup = this.readOperatorTaxGroup(cmd);
    if (!country.taxesEnabled) {
      return {
        netPrice: gross.toFixed(6),
        ...(operatorGroup !== undefined ? { taxRulesGroupId: String(operatorGroup) } : {}),
      };
    }

    const catalogueRate = this.parseRateCode(cmd.taxRate);
    let groupId: number;
    let rate: number;
    if (operatorGroup !== undefined) {
      const resolution = await this.taxRateResolver.resolveTaxRulesGroupRate(
        operatorGroup,
        country.countryId,
        this.connection.id,
        this.client
      );
      if (resolution.kind === 'unknown') {
        if (resolution.reason === 'transport') {
          throw new PrestashopApiException(
            `Could not read tax-rule group ${operatorGroup}: ${resolution.evidence}`,
            resolution.statusCode
          );
        }
        throw this.refuse(
          'TAX_GROUP_UNRESOLVED',
          `Tax-rule group ${operatorGroup} set in platformParams has no usable rate for ` +
            `${country.iso2}: ${resolution.evidence}.`
        );
      }
      if (catalogueRate !== undefined && !isSameTaxRate(resolution.rate, catalogueRate)) {
        throw this.refuse(
          'TAX_RATE_CONFLICT',
          `Tax-rule group ${operatorGroup} charges ${this.percent(resolution.rate)}% in ` +
            `${country.iso2}, but the catalogue rate for this product is ${cmd.taxRate}%. ` +
            `Pick a group with the catalogue rate, or fix the rate in the master catalogue.`
        );
      }
      groupId = operatorGroup;
      rate = resolution.rate;
    } else if (catalogueRate === 0) {
      groupId = 0;
      rate = 0;
    } else if (catalogueRate !== undefined) {
      const found = await this.taxRateResolver.findTaxRulesGroupForRate(
        catalogueRate * 100,
        country.countryId,
        this.connection.id,
        this.client
      );
      if (found !== null && typeof found === 'object') {
        throw new PrestashopApiException(
          `Could not read the shop's tax-rule groups: ${found.evidence}`,
          found.statusCode
        );
      }
      if (found === null) {
        throw this.refuse(
          'TAX_GROUP_NOT_FOUND',
          `No active tax-rule group in this shop charges ${cmd.taxRate}% in ${country.iso2}. ` +
            `Create one, or name a group in platformParams.id_tax_rules_group.`
        );
      }
      groupId = found;
      rate = catalogueRate;
    } else {
      throw this.refuse(
        'TAX_RATE_MISSING',
        'The master catalogue holds no tax rate for this product, so the price a buyer pays ' +
          "cannot be split into PrestaShop's tax-excluded price. Sync the product tax rate in " +
          'the master, or name a group in platformParams.id_tax_rules_group.'
      );
    }
    return {
      netPrice: (gross / (1 + rate)).toFixed(6),
      taxRulesGroupId: String(groupId),
      tax: { rate, countryId: country.countryId },
    };
  }

  /** `platformParams.id_tax_rules_group` as a non-negative integer, if set. */
  private readOperatorTaxGroup(cmd: PublishProductCommand): number | undefined {
    const raw = cmd.platformParams?.['id_tax_rules_group'];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return undefined;
    }
    const n = Number.parseInt(String(raw), 10);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }

  /**
   * An ADR-063 rate code as a fraction: `'23'` -> 0.23, exemption codes -> 0,
   * absent or unreadable -> `undefined`.
   */
  private parseRateCode(code: string | undefined): number | undefined {
    if (code === undefined) return undefined;
    const trimmed = code.trim().toLowerCase();
    if (trimmed === 'zw' || trimmed === 'np' || trimmed === 'oo') return 0;
    const pct = Number.parseFloat(trimmed);
    return Number.isFinite(pct) && pct >= 0 ? pct / 100 : undefined;
  }

  private percent(fraction: number): string {
    return String(Math.round(fraction * 1_000_000) / 10_000);
  }

  private refuse(code: string, message: string): ProductPublishRejectedException {
    return new ProductPublishRejectedException(
      this.connection.adapterKey ?? DEFAULT_ADAPTER_KEY,
      0,
      [{ code, message }]
    );
  }

  /** The variant's SKU, or `undefined` when it has none. Refuses one PrestaShop cannot store. */
  private readSku(cmd: PublishProductCommand): string | undefined {
    const sku = cmd.sku?.trim() ?? '';
    if (sku === '') return undefined;
    const problem = findReferenceProblem(sku);
    if (problem !== null) throw this.refuse(problem.code, problem.message);
    return sku;
  }

  /**
   * The `reference` to write, or `undefined` to leave the one in the shop.
   *
   * A SKU another product has is refused on a create. A record already in the
   * shop is published with a warning instead, so its price and stock keep
   * following the catalogue. An OL id left in the reference is cleared.
   */
  private async resolveReference(
    cmd: PublishProductCommand,
    sku: string | undefined,
    current: { reference: unknown; label: string } | null,
    owner: SkuOwner,
    languageId: string,
    warnings: string[]
  ): Promise<string | undefined> {
    const shopReference = readColumn(current?.reference);
    const fallback = shopReference === cmd.internalVariantId ? '' : undefined;
    if (sku === undefined) return fallback;
    if (sku === shopReference) return sku;

    const holder = await this.findSkuHolder(sku, owner, languageId, warnings);
    if (holder === null) return sku;

    const message =
      `The SKU "${sku}" is already the reference of ${holder} in this shop. Change the SKU of ` +
      `this variant in the catalogue, or the reference in PrestaShop, then publish again.`;
    if (current === null) throw this.refuse('SKU_ALREADY_USED', message);
    warnings.push(`sku: ${message} The rest of ${current.label} was updated.`);
    return fallback;
  }

  /**
   * Which other product of the shop has this SKU, on itself or on a
   * combination, or `null` when none has. PrestaShop itself accepts two
   * products with one reference.
   *
   * The match is decided here: the shop compares without case, and only the
   * exact code is the same SKU.
   */
  private async findSkuHolder(
    sku: string,
    owner: SkuOwner,
    languageId: string,
    warnings: string[]
  ): Promise<string | null> {
    if (!isSearchableReference(sku)) {
      warnings.push(
        `sku: PrestaShop cannot search for the SKU "${sku}", so OpenLinker did not check ` +
          `whether another product in the shop has it`
      );
      return null;
    }
    const context = { connectionId: this.connection.id, detail: `searching for SKU "${sku}"` };
    const isOwn = (row: PrestashopCombinationListItem): boolean =>
      owner.combinationId === undefined
        ? String(row.id_product) === owner.productId
        : String(row.id) === owner.combinationId;

    try {
      const product = await findAcrossPrestashopResourcePages<PrestashopProductListItem>(
        this.client,
        'products',
        { custom: { reference: sku }, display: '[id,reference,name]' },
        (row) => readColumn(row.reference) === sku && String(row.id) !== owner.productId,
        context
      );
      if (product !== null) {
        return this.describeProduct(String(product.id), product.name, languageId);
      }

      const combination = await findAcrossPrestashopResourcePages<PrestashopCombinationListItem>(
        this.client,
        'combinations',
        { custom: { reference: sku }, display: '[id,id_product,reference]' },
        (row) => readColumn(row.reference) === sku && !isOwn(row),
        context
      );
      if (combination === null) return null;
      const productId = String(combination.id_product);
      const parent = await this.client.getResource<PrestashopShopProduct>('products', productId);
      return `a variant of ${this.describeProduct(productId, parent.name, languageId)}`;
    } catch (err) {
      if (err instanceof PrestashopPermissionDeniedException && err.resource === 'combinations') {
        warnings.push(
          `sku: the webservice key may not read "combinations", so OpenLinker did not check ` +
            `whether a variant in the shop has the SKU "${sku}"`
        );
        return null;
      }
      throw this.toPublishError(err);
    }
  }

  private describeProduct(productId: string, name: unknown, languageId: string): string {
    const text = readLangText(name, languageId);
    return text === '' ? `product ${productId}` : `product ${productId} "${text}"`;
  }

  /** The `ean13` to write, or `undefined`, with a warning, when the shop cannot store the value. */
  private async resolveBarcode(
    barcode: string | undefined,
    record: 'product' | 'combination',
    warnings: string[]
  ): Promise<string | undefined> {
    if (barcode === undefined || barcode.trim() === '') return undefined;
    const digits = toPrestashopBarcode(barcode);
    if (digits === null) {
      warnings.push(`barcode: "${barcode}" is not a valid EAN or GTIN, so it was not sent`);
      return undefined;
    }
    if (digits.length === 14 && record === 'combination') {
      warnings.push(
        `barcode: "${digits}" has 14 digits, and PrestaShop stores at most 13 on a variant, so it was not sent`
      );
      return undefined;
    }
    if (digits.length === 14 && !storesGtin14(await this.readShopVersion())) {
      warnings.push(
        `barcode: "${digits}" has 14 digits, and only PrestaShop 9 or newer stores them, so it was not sent`
      );
      return undefined;
    }
    return digits;
  }

  /** The shop's version, or `undefined` when it cannot be read: a barcode never stops a publish. */
  private async readShopVersion(): Promise<string | undefined> {
    try {
      const rows = await this.client.listResources<{ value?: string }>(
        'configurations',
        { custom: { name: 'PS_VERSION_DB' } },
        1,
        0
      );
      return rows[0]?.value;
    } catch (err) {
      this.logger.warn(
        `Could not read the PrestaShop version on connection ${this.connection.id}: ` +
          (err as Error).message
      );
      return undefined;
    }
  }

  /**
   * The request body of a product. A field left out is stored as empty or 0, so
   * an update starts from the product as the shop has it. `fields` holds what
   * differs between a simple product and one with variants.
   */
  private buildProductBody(
    cmd: PublishProductCommand,
    languageId: string,
    featureAssociations: PrestashopFeatureAssociation[],
    target: PublishTarget | null,
    fields: Record<string, unknown> & { active: '0' | '1' }
  ): PrestashopProductWriteBody {
    const title = cmd.content?.title ?? '';
    const slug = (cmd.content?.seo?.slug ?? this.slugify(title)) || 'product';

    // Fall back to PS Home category (id 2) when no category is provided — '0' is
    // not a valid PS parent and may be rejected. Home is the first visible level
    // in the PS category tree; operators can override via connection.config.rootCategoryId.
    const defaultCategoryId =
      cmd.destinationCategoryIds[0] ??
      (readColumn(target?.product.id_category_default) ||
        String((this.connection.config?.rootCategoryId as number | string | undefined) ?? 2));

    const body: PrestashopProductWriteBody = {
      ...(target !== null ? toWritableBody(target.product, PRODUCT_FIELDS_NOT_WRITTEN_BACK) : {}),
      // `state` 0 is an unsaved draft: a product the seller finished has 1, and
      // keeps the sale settings the seller chose.
      ...(readColumn(target?.product.state) !== '1' ? PRESTASHOP_ON_SALE_FIELDS : {}),
      ...(cmd.platformParams ?? {}),
      ...fields,
      name: langField(title, languageId),
      link_rewrite: langField(slug, languageId),
      id_category_default: defaultCategoryId,
    };

    if (cmd.content?.description != null) {
      body.description = langField(cmd.content.description, languageId);
    }

    // A product in no category cannot be opened in the storefront.
    const categoryIds =
      cmd.destinationCategoryIds.length === 0 &&
      (target === null || readAssociationIds(target.product.associations?.categories).length === 0)
        ? [defaultCategoryId]
        : cmd.destinationCategoryIds;
    const hasCategories = categoryIds.length > 0;
    const hasFeatures = featureAssociations.length > 0;
    if (hasCategories || hasFeatures) {
      body.associations = {
        ...(hasCategories
          ? {
              categories: {
                category: categoryIds.map((id) => ({ id: String(id) })),
              },
            }
          : {}),
        ...(hasFeatures ? { product_features: { product_feature: featureAssociations } } : {}),
      };
    }

    if (cmd.content?.seo?.title != null) {
      body.meta_title = langField(cmd.content.seo.title, languageId);
    }
    if (cmd.content?.seo?.description != null) {
      body.meta_description = langField(cmd.content.seo.description, languageId);
    }

    return body;
  }

  /**
   * The shop product this publish updates, or `null` to create one: the linked
   * product, else one an earlier attempt created without its mapping being
   * saved (#1107).
   *
   * A failed lookup throws. Read as "no match" it would create a duplicate.
   */
  private async findPublishTarget(
    cmd: PublishProductCommand,
    linked: PrestashopShopId | null
  ): Promise<PublishTarget | null> {
    if (linked !== null) {
      const id = linked.productId;
      try {
        return {
          id,
          product: await this.client.getResource<PrestashopShopProduct>('products', id),
        };
      } catch (err) {
        throw this.toTargetError(err, id);
      }
    }
    const orphan =
      (await this.findProductByColumn('supplier_reference', cmd.internalVariantId)) ??
      // Products created by older versions carry the id here.
      (await this.findProductByColumn('reference', cmd.internalVariantId));
    return orphan === null ? null : { id: String(orphan.id), product: orphan };
  }

  /** The product whose column is exactly `value`; the re-check covers a filter the shop dropped. */
  private async findProductByColumn(
    column: 'supplier_reference' | 'reference',
    value: string
  ): Promise<PrestashopShopProduct | null> {
    try {
      const rows = await this.client.listResources<PrestashopShopProduct>('products', {
        custom: { [column]: value },
      });
      return rows.find((row) => readColumn(row[column]) === value) ?? null;
    } catch (err) {
      throw this.toPublishError(err);
    }
  }

  /** Set the stock of a product (`combinationId` `'0'`) or of one of its combinations. */
  private async updateStock(
    productId: string,
    combinationId: string,
    quantity: number,
    warnings: string[]
  ): Promise<void> {
    const record = combinationId === '0' ? 'this product' : 'this variant';
    const failed = (reason: string): void => {
      warnings.push(
        `stock: could not set the stock of ${record} to ${quantity} in the shop - ${reason.replace(/\.+$/, '')}. ` +
          `Set it in PrestaShop, or publish the product again from the product list.`
      );
    };
    // Fully best-effort: PS creates the product before returning, so if any step
    // here throws the core service won't persist the identifier mapping. The retry
    // does not duplicate — findPublishTarget finds the product by its retry key
    // (#1107).
    try {
      // The id_product filter has to reach the shop. While it was double-wrapped PS
      // ignored it, so rows[0] was the first row of an unfiltered page and this PATCH
      // wrote the new product's stock onto an arbitrary unrelated product (#2616).
      const rows = await this.client.listResources<PrestashopStockAvailableItem>(
        'stock_availables',
        {
          custom: { id_product: productId, id_product_attribute: combinationId },
        }
      );

      // Re-checked locally as well as filtered, because the PATCH below sets
      // `id_product`: writing an arbitrary row would not merely store a wrong
      // quantity, it would reassign another product's stock row to this
      // product. The filter reaching the shop is the fix for #2616; this makes
      // a dropped filter a no-op instead of damage.
      const row = rows.find(
        (candidate) =>
          String(candidate.id_product) === productId &&
          String(candidate.id_product_attribute ?? '0') === combinationId
      );
      if (!row) {
        this.logger.warn(
          `No stock_available row found for product ${productId} variant ${combinationId} on connection ${this.connection.id} — stock not updated.`
        );
        failed('PrestaShop has no stock record for it');
        return;
      }

      // PS WS PUT takes the FULL resource body: a body of three fields is
      // refused with 400 (it lacks id_product_attribute, id_shop,
      // depends_on_stock, out_of_stock), which left a published product at 0.
      // The read-back row is spread and only `quantity` overlaid, exactly as the
      // inventory master's adjustment does.
      const saId = String(row.id);
      await this.client.updateResource('stock_availables', saId, {
        ...row,
        id: saId,
        id_product: productId,
        quantity: String(quantity),
      });
    } catch (err) {
      this.logger.warn(
        `Stock update failed for product ${productId} variant ${combinationId} on connection ${this.connection.id} — left unset.`,
        (err as Error).stack
      );
      failed((err as Error).message);
    }
  }

  /**
   * Resolve-or-create PS Feature and FeatureValue resources for each parameter.
   * Hard-fail: if PS rejects a feature write the product body would be incomplete,
   * so the error propagates to the caller (unlike best-effort image upload).
   */
  private async provisionFeatures(
    parameters: OfferParameter[],
    languageId: string
  ): Promise<PrestashopFeatureAssociation[]> {
    const associations: PrestashopFeatureAssociation[] = [];

    for (const param of parameters) {
      const featureName = param.id;

      // Resolve or create the feature
      // Same reasoning as provisionCategory: a multilang `name` filter the shop
      // ignores would return nothing and mint a duplicate feature. There is no
      // plain column to narrow features by, so the whole level is scanned (#2616).
      const existingFeature = await this.findByLangText<PrestashopFeatureListItem>(
        'product_features',
        {},
        languageId,
        featureName,
        (f) => f.name
      );

      let featureId: string;
      if (existingFeature) {
        featureId = String(existingFeature.id);
      } else {
        const created = await this.client.createResource<PrestashopFeatureResponse>(
          'product_features',
          { name: langField(featureName, languageId) }
        );
        featureId = String(created.id);
      }

      // Resolve or create each feature value
      for (const value of param.values ?? []) {
        const existingValue = await this.findByLangText<PrestashopFeatureValueListItem>(
          'product_feature_values',
          { id_feature: featureId },
          languageId,
          value,
          (v) => v.value
        );

        let featureValueId: string;
        if (existingValue) {
          featureValueId = String(existingValue.id);
        } else {
          const created = await this.client.createResource<PrestashopFeatureValueResponse>(
            'product_feature_values',
            { id_feature: featureId, value: langField(value, languageId) }
          );
          featureValueId = String(created.id);
        }

        associations.push({ id: featureId, id_feature_value: featureValueId });
      }
    }

    return associations;
  }

  /**
   * Upload product images best-effort and answer the shop id of each. Per-image fetch or upload failures are
   * appended to `warnings` and processing continues — mirrors the `updateStock`
   * posture. An unset image can be recovered on the next publish/sync cycle.
   */
  private async uploadImages(
    productId: string,
    imageUrls: readonly string[],
    warnings: string[]
  ): Promise<PhotoIds> {
    const uploaded: PhotoIds = {};
    for (const url of imageUrls) {
      try {
        const controller = new AbortController();
        const timeoutMs: number =
          (this.connection.config?.timeoutMs as number | undefined) ?? 30000;
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        let bytes: Uint8Array;
        let mimeType: string;
        try {
          // Downloads source image BYTES from the master product's URLs, not
          // from the destination PrestaShop — so it belongs on the source
          // connection's transport, which this adapter cannot reach. Same
          // shape as the Allegro image-upload download path (#1968); both are
          // tracked as the same #1810 follow-up.
          // eslint-disable-next-line no-restricted-globals -- source-image bytes, belongs on the SOURCE connection's transport which this adapter cannot reach (#1810 follow-up)
          const response = await (this.fetchImpl ?? globalThis.fetch)(url, {
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
          }
          const buffer = await response.arrayBuffer();
          bytes = new Uint8Array(buffer);
          mimeType = (response.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
        } finally {
          clearTimeout(timeoutId);
        }

        const filename = url.split('/').pop()?.split('?')[0] ?? 'image';
        const image = await this.client.uploadImage(
          `images/products/${productId}`,
          bytes,
          mimeType,
          filename
        );
        uploaded[url] = image.id;
      } catch (err) {
        this.logger.warn(
          `Image upload failed for product ${productId} url="${url}" connection=${this.connection.id} — skipped.`,
          (err as Error).stack
        );
        warnings.push(
          `imageUrls: failed to upload "${url}" for product ${productId} — ${(err as Error).message}`
        );
      }
    }
    return uploaded;
  }

  private toPublishError(error: unknown): unknown {
    if (
      error instanceof PrestashopApiException &&
      error.statusCode != null &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      const adapterKey = this.connection.adapterKey ?? DEFAULT_ADAPTER_KEY;
      return new ProductPublishRejectedException(adapterKey, error.statusCode, [
        { code: String(error.statusCode), message: error.message },
      ]);
    }
    return error;
  }

  private slugify(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  /**
   * Find the row on one level whose multilang field equals `expected`, scanning
   * every page of that level.
   *
   * Two failure modes are closed together. The WebService filters multilang
   * columns unevenly, so the name comparison is always done locally rather than
   * delegated - an ignored filter answers with an empty page, and a resolve-or-
   * create caller reads that as "absent" and creates a duplicate. And a single
   * page can legitimately not hold the whole level, which is the same silent miss
   * one step further out, so the scan pages until the shop returns a short page.
   * Exhausting the page budget throws `PrestashopTruncatedReadException`: a
   * duplicate category or feature is worse than a failed publish, and only a
   * throw makes the operator aware (#2616). The paging itself is the shared
   * primitive every PrestaShop list read now uses (#2608).
   *
   * The paging carries no explicit sort, because `PrestashopQueryFilters` exposes
   * none. PrestaShop answers an unsorted collection read in primary-key order, so
   * the pages tile the level as long as nothing inserts into it mid-scan - which a
   * catalogue level is not doing during a publish. The one hole left is a
   * concurrent insert into the same level shifting a row across a page boundary,
   * which would be missed and duplicated. That needs a write racing this scan on
   * the same parent, where the old code duplicated on any publish whose unfiltered
   * page simply did not happen to contain the node.
   *
   * @param resource - PrestaShop collection to scan
   * @param custom - plain-column filters that narrow the level, may be empty
   * @param languageId - PS language id whose text is compared
   * @param expected - exact text to match
   * @param readField - reads the multilang field off a row
   */
  private async findByLangText<T>(
    resource: string,
    custom: Record<string, string | number>,
    languageId: string,
    expected: string,
    readField: (row: T) => string | PrestashopLangField
  ): Promise<T | null> {
    return findAcrossPrestashopResourcePages<T>(
      this.client,
      resource,
      { custom },
      (row) => readLangText(readField(row), languageId) === expected,
      {
        connectionId: this.connection.id,
        detail: `searching for "${expected}"`,
      }
    );
  }
}
