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
 * Publish model (ADR-024 §1/§3): each OL variant publishes as its own simple
 * product (create on first publish, upsert via `externalProductId` thereafter).
 * Stock is set via the auto-created `stock_availables` row after create/upsert —
 * PS WS does not accept `quantity` inline on the product body.
 *
 * `ShopProductVisibilityWriter` (#3962) takes a product deleted at the master
 * off sale by flipping its `active` flag (read-modify-write, see
 * `setShopProductVisibility`).
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */
import { Logger } from '@openlinker/shared/logging';
import type { FetchLike } from '@openlinker/shared/http';
import type { Connection } from '@openlinker/core/identifier-mapping';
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
  type ShopProductLister,
  type ShopProductManagerPort,
  type ShopProductPage,
  type ShopProductVisibilityWriter,
} from '@openlinker/core/listings';

import { PRESTASHOP_DESCRIPTION_FORMAT } from './prestashop-description-format';
import { PrestashopShopProductReader } from './prestashop-shop-product.reader';
import type { PrestashopTaxRateResolver } from '../../provisioners/prestashop-tax-rate.resolver';
import type { PrestashopSalesCountryResolver } from '../../provisioners/prestashop-sales-country.resolver';
import {
  PrestashopApiException,
  PrestashopResourceNotFoundException,
} from '@openlinker/integrations-prestashop';
import { findAcrossPrestashopResourcePages } from '../../http/prestashop-paged-read';

import type { IPrestashopWebserviceClient } from '../../http/prestashop-webservice.client.interface';
import type {
  PrestashopCategoryListItem,
  PrestashopCategoryResponse,
  PrestashopFeatureAssociation,
  PrestashopFeatureListItem,
  PrestashopFeatureResponse,
  PrestashopFeatureValueListItem,
  PrestashopFeatureValueResponse,
  PrestashopLangField,
  PrestashopProductListItem,
  PrestashopProductResponse,
  PrestashopProductWriteBody,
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

/**
 * A multi-language field as the JSON read reports it (`[{ id, value }]`),
 * which is a different shape from the XML the write sends.
 */
function isJsonLangField(value: unknown): value is Array<{ id: string | number; value: unknown }> {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (entry) =>
        entry !== null &&
        typeof entry === 'object' &&
        'id' in entry &&
        'value' in entry &&
        Object.keys(entry as object).length === 2,
    )
  );
}

function langField(value: string, languageId = '1'): PrestashopLangField {
  return { language: [{ '@_id': languageId, '#text': value }] };
}

/** JSON answers with a list of ids, XML with `{ image: one | many }`. */
function countAssociatedImages(images: unknown): number {
  const entries =
    typeof images === 'object' && images !== null && !Array.isArray(images)
      ? (images as { image?: unknown }).image
      : images;
  if (Array.isArray(entries)) return entries.length;
  return entries == null || entries === '' ? 0 : 1;
}

export class PrestashopProductPublisherAdapter
  implements
    ShopProductManagerPort,
    CategoryProvisioner,
    ShopProductVisibilityWriter,
    ShopProductLister
{
  private readonly logger = new Logger(PrestashopProductPublisherAdapter.name);
  private shopProducts?: PrestashopShopProductReader;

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
  ) {}

  /** The products the shop already has (#4729). One reader, so it reads the option names once. */
  listShopProducts({ cursor }: { cursor: string | null }): Promise<ShopProductPage> {
    this.shopProducts ??= new PrestashopShopProductReader(this.client, this.connection);
    return this.shopProducts.readPage(cursor);
  }

  async publishProduct(cmd: PublishProductCommand): Promise<PublishProductResult> {
    const languageId = String(
      cmd.platformParams?.languageId ?? (this.connection.config?.langId as number | undefined) ?? 1
    );

    // Provision features hard-fail: associations are structural — a product without
    // its declared features is semantically incomplete, unlike a missing image.
    const featureAssociations =
      cmd.parameters != null && cmd.parameters.length > 0
        ? await this.provisionFeatures(cmd.parameters, languageId)
        : [];

    const pricing = await this.resolveShopPricing(cmd);
    const body = this.buildProductBody(cmd, languageId, featureAssociations, pricing);
    const isUpsert = cmd.externalProductId != null && cmd.externalProductId !== '';

    this.logger.debug(
      `Publishing variant=${cmd.internalVariantId} connection=${this.connection.id} ` +
        `mode=${isUpsert ? 'upsert' : 'create'} status=${cmd.status}`
    );

    let response: PrestashopProductResponse;
    let existed = isUpsert;
    try {
      if (isUpsert) {
        response = await this.client.updateResource<PrestashopProductResponse>(
          'products',
          String(cmd.externalProductId),
          { id: String(cmd.externalProductId), ...body }
        );
      } else {
        // Create-idempotency guard (#1107, Piotr review): a prior attempt may have
        // created the product but died before core persisted the identifier
        // mapping, leaving an orphan. Because `body.reference` = internalVariantId
        // is a stable server-side key, look it up first and ADOPT the orphan
        // (update it) instead of creating a duplicate. A lookup miss → first
        // publish → create. A lookup error propagates (mapped below) rather than
        // falling through to create, so a flaky GET can never spawn a duplicate.
        const orphanId = await this.findExistingByReference(cmd.internalVariantId);
        existed = orphanId != null;
        response =
          orphanId != null
            ? await this.client.updateResource<PrestashopProductResponse>('products', orphanId, {
                id: orphanId,
                ...body,
              })
            : await this.client.createResource<PrestashopProductResponse>('products', body);
      }
    } catch (err) {
      throw this.toPublishError(err);
    }

    const productId = String(response.id);
    await this.updateStock(productId, cmd.stock);

    // Upload images best-effort: per-image failures are warned, not fatal.
    // Mirrors the updateStock posture — an unset image heals on the next sync.
    const warnings: string[] = [];
    // PrestaShop adds an uploaded photo to the ones it has, so a product that exists gets
    // photos only while it has none (#4710). Otherwise every update doubled the gallery.
    if (
      cmd.content?.imageUrls != null &&
      cmd.content.imageUrls.length > 0 &&
      !(existed && (await this.hasImages(productId)))
    ) {
      await this.uploadImages(productId, cmd.content.imageUrls, warnings);
    }

    // Derive the observed status from response.active (the contract says
    // PublishProductResult.status is the state observed after the call, not the
    // requested state — PS always echoes back what it persisted).
    const status: PublishProductStatus = String(response.active) === '1' ? 'published' : 'draft';
    return {
      externalProductId: productId,
      status,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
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
    const productId = cmd.externalProductId;
    let product: Record<string, unknown>;
    try {
      product = await this.client.getResource<Record<string, unknown>>('products', productId);
    } catch (err) {
      throw this.toVisibilityError(err, productId);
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
        ...this.toWritableProductBody(product),
        id: productId,
        active,
      });
    } catch (err) {
      throw this.toVisibilityError(err, productId);
    }
  }

  /** The read product as a PUT body: XML lang fields, no associations, no read-only fields. */
  private toWritableProductBody(product: Record<string, unknown>): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    const skipped = new Set<string>([...PRODUCT_FIELDS_NOT_WRITTEN_BACK, 'associations']);
    for (const [key, value] of Object.entries(product)) {
      if (skipped.has(key)) continue;
      body[key] = isJsonLangField(value)
        ? {
            language: value.map((entry) => ({
              '@_id': String(entry.id),
              '#text':
                typeof entry.value === 'string' || typeof entry.value === 'number'
                  ? String(entry.value)
                  : '',
            })),
          }
        : value;
    }
    return body;
  }

  /** A product gone shop-side is a stale mapping; everything else maps like a publish. */
  private toVisibilityError(error: unknown, productId: string): unknown {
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
  private async resolveShopPricing(
    cmd: PublishProductCommand
  ): Promise<{ netPrice: string; taxRulesGroupId?: string }> {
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
      if (catalogueRate !== undefined && Math.abs(resolution.rate - catalogueRate) > 0.000001) {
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
          'cannot be split into PrestaShop\'s tax-excluded price. Sync the product tax rate in ' +
          'the master, or name a group in platformParams.id_tax_rules_group.'
      );
    }
    return {
      netPrice: (gross / (1 + rate)).toFixed(6),
      taxRulesGroupId: String(groupId),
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
    return new ProductPublishRejectedException(this.connection.adapterKey ?? DEFAULT_ADAPTER_KEY, 0, [
      { code, message },
    ]);
  }

  private buildProductBody(
    cmd: PublishProductCommand,
    languageId: string,
    featureAssociations: PrestashopFeatureAssociation[],
    pricing: { netPrice: string; taxRulesGroupId?: string }
  ): PrestashopProductWriteBody {
    const title = cmd.content?.title ?? '';
    const slug = (cmd.content?.seo?.slug ?? this.slugify(title)) || 'product';

    const body: PrestashopProductWriteBody = {
      ...(cmd.platformParams ?? {}),
      name: langField(title, languageId),
      link_rewrite: langField(slug, languageId),
      // Stable idempotency key — see findExistingByReference (#1107). Explicit so
      // it always wins over any un-modeled platformParams.reference.
      reference: cmd.internalVariantId,
      // Net, computed from the gross catalogue price with the group written
      // below (ADR-077) - never the gross figure in PrestaShop's net field.
      price: pricing.netPrice,
      ...(pricing.taxRulesGroupId !== undefined
        ? { id_tax_rules_group: pricing.taxRulesGroupId }
        : {}),
      active: cmd.status === 'published' ? '1' : '0',
      // Fall back to PS Home category (id 2) when no category is provided — '0' is
      // not a valid PS parent and may be rejected. Home is the first visible level
      // in the PS category tree; operators can override via connection.config.rootCategoryId.
      id_category_default:
        cmd.destinationCategoryIds[0] ??
        String((this.connection.config?.rootCategoryId as number | string | undefined) ?? 2),
    };

    if (cmd.content?.description != null) {
      body.description = langField(cmd.content.description, languageId);
    }

    const hasCategories = cmd.destinationCategoryIds.length > 0;
    const hasFeatures = featureAssociations.length > 0;
    if (hasCategories || hasFeatures) {
      body.associations = {
        ...(hasCategories
          ? {
              categories: {
                category: cmd.destinationCategoryIds.map((id) => ({ id: String(id) })),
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
   * Look up an existing product by its stable `reference` (= internalVariantId).
   * Returns the PS product id of a prior orphaned create, or null on a genuine
   * miss (first publish). Throws on a transport/API failure — the caller must NOT
   * treat an ambiguous lookup as "no match" and create, or the duplicate-product
   * hazard this guard closes would reopen (#1107).
   */
  private async findExistingByReference(reference: string): Promise<string | null> {
    const rows = await this.client.listResources<PrestashopProductListItem>('products', {
      custom: { reference },
    });
    // `reference` is a plain column, so the server filter is exact and this re-check
    // is a belt-and-braces guard against a partial match, not the thing that decides.
    // Contrast provisionCategory, where the match itself has to happen locally.
    const match = rows.find((row) => String(row.reference ?? '') === reference);
    return match ? String(match.id) : null;
  }

  private async updateStock(productId: string, quantity: number): Promise<void> {
    // Fully best-effort: PS creates the product before returning, so if any step
    // here throws the core service won't persist the identifier mapping. The retry
    // no longer duplicates — findExistingByReference adopts the orphan by its
    // stable `reference` (#1107). An unset stock heals on the next inventory sync.
    try {
      // The id_product filter has to reach the shop. While it was double-wrapped PS
      // ignored it, so rows[0] was the first row of an unfiltered page and this PATCH
      // wrote the new product's stock onto an arbitrary unrelated product (#2616).
      const rows = await this.client.listResources<PrestashopStockAvailableItem>(
        'stock_availables',
        {
          custom: { id_product: productId },
        }
      );

      // Re-checked locally as well as filtered, because the PATCH below sets
      // `id_product`: writing an arbitrary row would not merely store a wrong
      // quantity, it would reassign another product's stock row to this
      // product. The filter reaching the shop is the fix for #2616; this makes
      // a dropped filter a no-op instead of damage.
      const row = rows.find((candidate) => String(candidate.id_product) === productId);
      if (!row) {
        this.logger.warn(
          `No stock_available row found for product ${productId} on connection ${this.connection.id} — stock not updated.`
        );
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
        `Stock update failed for product ${productId} on connection ${this.connection.id} — left unset. Will self-heal on next inventory sync.`,
        (err as Error).stack
      );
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
   * Whether the shop product has a photo. A failed read answers yes: a gallery that is
   * not refreshed is visible and fixable, a doubled one has to be cleaned up by hand.
   */
  private async hasImages(productId: string): Promise<boolean> {
    try {
      const product = await this.client.getResource<{
        associations?: { images?: unknown };
      }>('products', productId);
      return countAssociatedImages(product.associations?.images) > 0;
    } catch (err) {
      this.logger.warn(
        `Could not read the photos of product ${productId} on connection ${this.connection.id}; ` +
          `none were sent: ${(err as Error).message}`
      );
      return true;
    }
  }

  /**
   * Upload product images best-effort. Per-image fetch or upload failures are
   * appended to `warnings` and processing continues — mirrors the `updateStock`
   * posture. An unset image can be recovered on the next publish/sync cycle.
   */
  private async uploadImages(
    productId: string,
    imageUrls: string[],
    warnings: string[]
  ): Promise<void> {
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
        await this.client.uploadImage(`images/products/${productId}`, bytes, mimeType, filename);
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
      (row) => this.extractLangText(readField(row), languageId) === expected,
      {
        connectionId: this.connection.id,
        detail: `searching for "${expected}"`,
      }
    );
  }

  private extractLangText(value: string | PrestashopLangField, languageId: string): string {
    if (typeof value === 'string') return value;
    return (
      value.language.find((l) => l['@_id'] === languageId)?.['#text'] ??
      value.language[0]?.['#text'] ??
      ''
    );
  }
}
