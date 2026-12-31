/**
 * Offer Builder Service
 *
 * Assembles a platform-neutral `CreateOfferCommand` from an OL internal variant
 * id. Fetches variant metadata via `IProductsService`, resolves the parent
 * master product via `ProductMasterPort` (for name/description/images/price),
 * resolves the marketplace category via `ICategoryResolutionService`
 * (barcode → per-source-category mapping → manual, provenance-aware), projects
 * the variant's attributes into neutral `OfferParameter[]` via
 * `IAttributeProjectionService`, and validates required fields. Throws
 * `OfferBuilderValidationException` with a list of issues when anything is
 * missing so callers can surface all problems at once — `OfferCreationExecution`
 * maps that to `business_failure` (ADR-007).
 *
 * Two publish gates (ADR-023 §5):
 *  1. unresolved category / price → `business_failure`.
 *  2. unresolved **offer-section** required parameters → `business_failure`.
 *     Product-section required params are deferred to the adapter / marketplace
 *     because Allegro catalog smart-link (#431/#808) inherits them from the
 *     card; gating them here would false-fail card-linked / bulk (#824) offers.
 *
 * Variant-group pre-resolution (#1065): for a multi-variant product (>1 sibling
 * variant) the builder stamps a platform-neutral `command.variantGroup`
 * (`groupId` = parent product id + this variant's flattened distinguishing
 * `attributes`). Adapters that group explicitly (Erli `externalVariantGroup`)
 * consume it; auto-grouping adapters (Allegro) ignore it. Single-variant /
 * simple products leave `variantGroup` absent and list standalone.
 *
 * Images: an operator override (`overrides.imageUrls`) wins unchanged;
 * otherwise a variant is listed with `resolveVariantDefaultImages` - its own
 * pictures first, then the product gallery minus the pictures dedicated to its
 * siblings - so the red variant's offer does not show the green cup.
 *
 * @module libs/core/src/listings/application/services
 * @implements {IOfferBuilderService}
 */

import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  CONNECTION_PORT_TOKEN,
  ConnectionPort,
  applyPricingRule,
  readPricingRule,
} from '@openlinker/core/identifier-mapping';
import { channelSendingOffIssues } from './channel-sending-off-issues';
import {
  AVAILABILITY_SERVICE_TOKEN,
  type IAvailabilityService,
} from '@openlinker/core/inventory';
import { AvailabilityUnknownError } from '../../domain/exceptions/availability-unknown.error';
import { OFFER_MAPPING_REPOSITORY_TOKEN } from '../../listings.tokens';
import { OfferMappingRepositoryPort } from '../../domain/ports/offer-mapping-repository.port';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type {
  CreateOfferCommand,
  CreateOfferOverrides,
  OfferManagerPort,
  OfferParameter,
  OfferProductSetComponent,
  OfferVariantGroup,
  SourceAttribute,
  SourceCategoryRef,
} from '@openlinker/core/listings';
import {
  isAdapterSuppliedParametersReader,
  isCategoryBrowser,
  isEanCategoryMatcher,
  isTaxonomyBorrower,
} from '@openlinker/core/listings';
import type { TaxonomyOwner } from '@openlinker/core/listings';
import type { Product, ProductGpsr, ProductMasterPort, ProductVariant } from '@openlinker/core/products';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  IBundleDefinitionService,
  IProductsService,
  PRODUCTS_SERVICE_TOKEN,
  resolveVariantDefaultImages,
} from '@openlinker/core/products';

import { MasterCatalogConnectionNotConfiguredException } from '../../domain/exceptions/master-catalog-connection-not-configured.exception';
import type { OfferBuilderValidationIssue } from '../../domain/exceptions/offer-builder-validation.exception';
import { OfferBuilderValidationException } from '../../domain/exceptions/offer-builder-validation.exception';
import {
  ATTRIBUTE_PROJECTION_SERVICE_TOKEN,
  CATEGORY_RESOLUTION_SERVICE_TOKEN,
} from '../../listings.tokens';
import { IAttributeProjectionService } from '../interfaces/attribute-projection.service.interface';
import { ICategoryResolutionService } from '../interfaces/category-resolution.service.interface';
import type { IOfferBuilderService } from '../interfaces/offer-builder.service.interface';
import type { BuildCreateOfferCommandInput } from '../types/offer-builder.types';
import type { AttributeProjectionMetadata } from '../types/attribute-projection.types';
import { buildProjectionMetadata } from './build-projection-metadata';
import { readMasterCatalogConnectionId } from './read-master-catalog-connection-id';
import {
  formatDescriptionForDestination,
  resolveOfferDescriptionFormat,
} from './description-format-resolution';
import { flattenAttributes } from './variant-attributes.util';
import { resolveCatalogueTaxRate } from './resolve-catalogue-tax-rate';

@Injectable()
export class OfferBuilderService implements IOfferBuilderService {
  private readonly logger = new Logger(OfferBuilderService.name);

  constructor(
    @Inject(PRODUCTS_SERVICE_TOKEN)
    private readonly productsService: IProductsService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    @Inject(CATEGORY_RESOLUTION_SERVICE_TOKEN)
    private readonly categoryResolution: ICategoryResolutionService,
    @Inject(ATTRIBUTE_PROJECTION_SERVICE_TOKEN)
    private readonly attributeProjection: IAttributeProjectionService,
    @Inject(AVAILABILITY_SERVICE_TOKEN)
    private readonly availabilityService: IAvailabilityService,
    @Inject(BUNDLE_DEFINITION_SERVICE_TOKEN)
    private readonly bundleDefinitions: IBundleDefinitionService,
    @Inject(OFFER_MAPPING_REPOSITORY_TOKEN)
    private readonly offerMappings: OfferMappingRepositoryPort
  ) {}

  async buildCreateOfferCommand(input: BuildCreateOfferCommandInput): Promise<CreateOfferCommand> {
    const issues: OfferBuilderValidationIssue[] = [];

    const variant = await this.productsService.getVariant(input.internalVariantId);
    if (!variant) {
      throw new OfferBuilderValidationException([
        {
          field: 'internalVariantId',
          code: 'NOT_FOUND',
          message: `Variant ${input.internalVariantId} not found`,
        },
      ]);
    }

    const connection = await this.connectionPort.get(input.connectionId);
    // #4775 - a channel with stock or price sending off gets no new listing.
    const sendingOff = channelSendingOffIssues(connection.config);
    if (sendingOff.length > 0) {
      throw new OfferBuilderValidationException(sendingOff);
    }
    const masterConnectionId = readMasterCatalogConnectionId(connection.config);
    if (!masterConnectionId) {
      throw new MasterCatalogConnectionNotConfiguredException(input.connectionId);
    }

    const productMaster = await this.integrationsService.getCapabilityAdapter<ProductMasterPort>(
      masterConnectionId,
      'ProductMaster'
    );
    const product = await productMaster.getProduct(variant.productId);

    // A destination that browses/owns its taxonomy (Allegro — `CategoryBrowser`
    // / `EanCategoryMatcher`) needs a resolved marketplace category before the
    // offer can be built. A `borrows` destination (Erli, #1096 / ADR-025 §3)
    // falls back to source-shop categories (or none), so it must NOT block here.
    const destination = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
      input.connectionId,
      'OfferManager'
    );
    const requiresResolvedCategory =
      isCategoryBrowser(destination) || isEanCategoryMatcher(destination);

    // #1045 — a `borrows` destination (ERLI) names the owner taxonomy whose
    // category/attribute mappings it reuses verbatim. Read it once from the
    // already-resolved adapter (no extra resolution downstream) and thread it +
    // the master connection through category resolution and attribute projection.
    const borrowedTaxonomy: TaxonomyOwner | undefined = isTaxonomyBorrower(destination)
      ? destination.getBorrowedTaxonomy()
      : undefined;

    // #1741: an operator-supplied per-offer EAN override wins over the variant's
    // own barcode at BOTH catalog sites (category-resolution-by-barcode below and
    // the `variantBarcode` self-link), so a corrected/rescued EAN actually links
    // the card and groups instead of reaching the builder as null.
    // An empty override is the operator's explicit "no barcode" (#4036): it must
    // not fall back to the master barcode, or the offer is still category-matched
    // and card-linked by a barcode the operator removed.
    const overrideEan = input.overrides?.ean;
    const explicitlyNoBarcode = overrideEan !== undefined && overrideEan.trim() === '';
    const effectiveBarcode = explicitlyNoBarcode
      ? null
      : (overrideEan ?? variant.ean ?? variant.gtin ?? null);

    const categoryId = await this.resolveCategory(
      input,
      effectiveBarcode,
      product.categories,
      { borrowedTaxonomy, sourceConnectionId: masterConnectionId }
    );
    if (!categoryId && requiresResolvedCategory) {
      issues.push({
        field: 'overrides.categoryId',
        code: 'REQUIRED',
        message:
          'No automatic category match for variant barcode and no override provided; supply overrides.categoryId',
      });
    }

    const price = this.resolvePrice(input, product, variant, connection.config, issues);

    // Gate 1 — category / price. Throw before projection: projection needs a
    // resolved category, and surfacing all field problems at once is the
    // builder's contract.
    if (issues.length > 0) {
      throw new OfferBuilderValidationException(issues);
    }

    // Category params only exist relative to a resolved marketplace category. A
    // `borrows` destination with no resolved category (Erli source-shop fallback)
    // carries no projected params (#1096) — skip the projection rather than query
    // it for a null category.
    const parameters = categoryId
      ? await this.buildOfferParameters(
          input,
          masterConnectionId,
          categoryId,
          variant.attributes ?? {},
          borrowedTaxonomy,
          buildProjectionMetadata(product, variant, effectiveBarcode),
          destination
        )
      : [];

    // #1065 — a multi-variant product (>1 sibling) becomes one grouped listing.
    // The sibling count is the populate decision; the actual fan-out (after the
    // #824 barcode filter) can be smaller and need not match. Resolved after the
    // validation throw above so a build that fails validation skips the read.
    const siblings = await this.productsService.getVariantsByProductId(variant.productId);
    // A sibling deleted at the master (#1689 `isStale`) is not listed, so it
    // must not turn the last live variant into a group of one.
    const variantGroup = this.resolveVariantGroup(
      variant,
      siblings.filter((sibling) => sibling.isStale !== true).length
    );

    // A blank override is an emptied field, not a title: no destination lists
    // an offer without one, so it falls back to the master name exactly like
    // an absent override does.
    const title = input.overrides?.title?.trim() ? input.overrides.title : product.name;
    // ADR-046: shape the description into what THIS destination accepts, using
    // the format the already-resolved adapter declares. Returns undefined when
    // nothing survives, which the cleanup below then omits - the Allegro
    // adapter used to implement that emptiness check locally.
    const description = formatDescriptionForDestination(
      input.overrides?.description ?? product.description,
      resolveOfferDescriptionFormat(destination)
    );
    const imageUrls =
      input.overrides?.imageUrls ??
      resolveVariantDefaultImages(variant, siblings, product.images);

    const overrides = {
      title,
      description,
      categoryId,
      imageUrls,
      platformParams: input.overrides?.platformParams,
    };

    // Strip both null and undefined so the command shape stays tidy and
    // adapters see a consistent "absent field" regardless of whether the
    // source was a missing override or a null Product field.
    const cleanedOverrides: CreateOfferCommand['overrides'] = {};
    if (overrides.title != null) cleanedOverrides.title = overrides.title;
    if (overrides.description != null) cleanedOverrides.description = overrides.description;
    if (overrides.categoryId != null) cleanedOverrides.categoryId = overrides.categoryId;
    if (overrides.imageUrls != null) cleanedOverrides.imageUrls = overrides.imageUrls;
    if (overrides.platformParams != null) {
      cleanedOverrides.platformParams = overrides.platformParams;
    }

    // #1096 — thread the master product's source-shop categories so a borrows
    // destination (Erli) can emit `source:"shop"` taxonomy when no marketplace
    // category was resolved. Neutral data; owns-taxonomy adapters ignore it.
    // F3: prefer the master's full category path (root→leaf, {id,name}) when
    // present so the breadcrumb carries names; otherwise fall back to the bare
    // ids the master always supplies.
    const sourceCategories: SourceCategoryRef[] =
      product.categoryBreadcrumb && product.categoryBreadcrumb.length > 0
        ? product.categoryBreadcrumb.map((c) => ({ id: c.id, name: c.name }))
        : (product.categories ?? []).map((id) => ({ id }));

    // #1096 F2 — thread the master product's features as neutral source-shop
    // attributes. A borrows destination (Erli) emits `source:"shop"`
    // `externalAttributes`; owns-taxonomy adapters ignore them. Each feature's
    // `id` is a stable slug of its name so the same feature is byte-stable across
    // runs (idempotency-friendly).
    const sourceAttributes: SourceAttribute[] = (product.features ?? [])
      .filter((f) => f.name.length > 0 && f.value.length > 0)
      .map((f) => ({ id: slugifyFeatureName(f.name), name: f.name, value: f.value }));

    // #1844 / #2323 — hold back the destination's per-connection stock safety
    // buffer so a fast-moving item keeps a cushion and can't oversell between
    // syncs. The seam owns the arithmetic now; default reserve 0 => the
    // operator's intended quantity passes through unchanged.
    //
    // `input.stock` is the caller's quantity, NOT master availability: on the
    // single-variant / passthrough paths it is the operator's stated intent
    // (the #823/#824 bulk path is what resolves master stock, upstream in
    // `BulkListingSubmitService`). Substituting available-to-promise here would
    // change published numbers on every passthrough offer.
    const stockControl = await this.availabilityService.applyPublishControls({
      quantity: input.stock,
      scope: { kind: 'channel', connectionId: input.connectionId },
    });
    if (stockControl.quantity === null) {
      // Raised BEFORE the command exists so no unbuffered quantity can escape.
      throw new AvailabilityUnknownError(input.connectionId, input.internalVariantId);
    }

    const command: CreateOfferCommand = {
      internalVariantId: input.internalVariantId,
      connectionId: input.connectionId,
      // `price` is guaranteed defined here because `issues` would have caught it above.
      price: price as { amount: number; currency: string },
      // Both publish knobs — the #1844 reserve and the #2610 zero threshold —
      // are applied inside `applyPublishControls`, which resolves the whole
      // policy for the scope and warns on either knob being present-but-invalid.
      stock: stockControl.quantity,
      publishImmediately: input.publishImmediately ?? false,
      overrides: Object.keys(cleanedOverrides).length > 0 ? cleanedOverrides : undefined,
      idempotencyKey: input.idempotencyKey,
      // #1500 — marketplaces require a condition ("Stan") on offer creation.
      // Default to 'new' when the operator supplies none so non-UI / borrows
      // paths never silently omit it; an explicit operator condition wins. The
      // neutral value stays platform-free — each adapter maps it to its wire id.
      condition: input.condition ?? 'new',
      ...(sourceCategories.length > 0 ? { sourceCategories } : {}),
      ...(sourceAttributes.length > 0 ? { sourceAttributes } : {}),
      // Neutral parameters (#1039/#1071): projected attributes merged with
      // operator-picked `overrides.parameters` (operator wins by id). The
      // destination adapter is the sole shaper (splits by `section`). Omitted
      // when empty so offers with no params keep their existing command shape.
      ...(parameters.length > 0 ? { parameters } : {}),
      // #431 — smart-link by barcode. Pre-resolved here so adapters that
      // need it (Allegro) don't have to re-fetch the variant.
      variantBarcode: effectiveBarcode,
      // #808 — smart-link by pre-resolved catalogue card. When the wizard
      // already matched a unique product card by EAN, thread its id straight
      // through so the adapter links it (and inherits its required product
      // parameters) instead of re-resolving — kept off `overrides` so the
      // adapter sees it as a top-level hint alongside `variantBarcode`.
      // A catalogue card belongs to a barcode, so none survives an explicit clear.
      productCardId: explicitlyNoBarcode ? null : (input.overrides?.productCardId ?? null),
    };

    // #2249 (ADR-063) — propagate the shop's rate onto the offer, in the same
    // pass that already carries price and stock. Read from OL's own catalogue
    // projection, so publishing does not depend on the shop being reachable and
    // the offer carries the same rate an invoice for it would.
    //
    // Set only when the shop actually has one: an absent rate must reach the
    // adapter as absent, so it can refuse rather than publish an offer with no
    // tax settings. Publishing rate-less is exactly what produced the offers
    // whose orders report `tax: null` today. What the adapter does with an
    // absent rate depends on `OL_TAX_RATE_STRICT_ENABLED`: off (the default) it
    // warns and publishes with the rate omitted; on, it refuses.
    const taxRate = await resolveCatalogueTaxRate(
      this.productsService,
      this.logger,
      product.id,
      input.internalVariantId
    );
    if (taxRate.code) {
      command.taxRate = taxRate.code;
      if (taxRate.countryIso2) command.taxRateCountry = taxRate.countryIso2;
    }

    // GPSR travels by value so the destination can prefer a product-level
    // declaration over its connection-level defaults. Set only when the master
    // stated something: absent must reach the adapter as absent, so it keeps
    // its own defaults rather than reading an empty object as "no producer".
    const gpsr = await this.resolveProductGpsr(product, variant.productId);
    if (gpsr) {
      command.gpsr = gpsr;
    }

    // #1065 — only set when populated, keeping the command shape tidy (mirrors
    // the `?? null` / cleanedOverrides posture above).
    if (variantGroup) {
      command.variantGroup = variantGroup;
    }

    // #3520 - a bundle publishes as a product set: one entry per component.
    const productSet = await this.resolveProductSet(input, {
      masterConnectionId,
      productMaster,
      borrowedTaxonomy,
    });
    if (productSet) {
      command.productSet = productSet;
      // A bundle made in OpenLinker has no photos of its own, and an offer
      // without any is refused by the marketplace: list it with the pictures of
      // its components unless the operator or the master supplied some.
      if (!command.overrides?.imageUrls?.length) {
        const fromComponents = productSet
          .flatMap((entry) => entry.imageUrls ?? [])
          .filter((url) => typeof url === 'string' && url.trim() !== '')
          .slice(0, 8);
        if (fromComponents.length > 0) {
          command.overrides = { ...command.overrides, imageUrls: fromComponents };
        }
      }
    }

    this.logger.debug(
      `Built CreateOfferCommand for variant=${input.internalVariantId} connection=${input.connectionId} categoryId=${categoryId ?? 'null'} params=${parameters.length} productCardId=${command.productCardId ?? 'null'}`
    );

    return command;
  }

  async resolveBundleComponents(input: {
    connectionId: string;
    internalVariantId: string;
    categoryId?: string;
  }): Promise<OfferProductSetComponent[] | undefined> {
    // Cheap exit first: most variants are not bundles, and the rest of this
    // needs the connection and two adapters.
    const definition = await this.bundleDefinitions.get(input.internalVariantId);
    if (!definition || definition.components.length === 0) {
      return undefined;
    }
    const connection = await this.connectionPort.get(input.connectionId);
    const masterConnectionId = readMasterCatalogConnectionId(connection.config);
    if (!masterConnectionId) {
      throw new MasterCatalogConnectionNotConfiguredException(input.connectionId);
    }
    const [productMaster, destination] = await Promise.all([
      this.integrationsService.getCapabilityAdapter<ProductMasterPort>(
        masterConnectionId,
        'ProductMaster'
      ),
      this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
        input.connectionId,
        'OfferManager'
      ),
    ]);
    return this.resolveProductSet(
      {
        internalVariantId: input.internalVariantId,
        connectionId: input.connectionId,
        stock: 0,
        ...(input.categoryId ? { overrides: { categoryId: input.categoryId } } : {}),
      },
      {
        masterConnectionId,
        productMaster,
        borrowedTaxonomy: isTaxonomyBorrower(destination)
          ? destination.getBorrowedTaxonomy()
          : undefined,
      }
    );
  }

  /**
   * The components of a bundle variant, resolved from the catalogue (#3520).
   * `undefined` for an ordinary variant, so its command is byte-identical to
   * before. A component whose variant or product is gone is a hard validation
   * failure: publishing the set without it would sell a different item than the
   * definition promises.
   */
  private async resolveProductSet(
    input: BuildCreateOfferCommandInput,
    ctx: {
      masterConnectionId: string;
      productMaster: ProductMasterPort;
      borrowedTaxonomy: TaxonomyOwner | undefined;
    }
  ): Promise<OfferProductSetComponent[] | undefined> {
    const definition = await this.bundleDefinitions.get(input.internalVariantId);
    if (!definition || definition.components.length === 0) {
      return undefined;
    }
    // One batched read: components that already have a live offer here are
    // card-linked from that offer, so their category/attributes are not resolved.
    const liveCounts = await this.offerMappings.countByConnectionAndVariants(
      input.connectionId,
      definition.components.map((component) => component.variantId)
    );
    // Batched reads (variants and their siblings), then one concurrent pass over
    // the components. `Promise.all` keeps the output in definition order.
    const productIds = [...new Set(definition.components.map((c) => c.productId))];
    const [variants, siblings, products] = await Promise.all([
      this.productsService.getVariantsByIds(definition.components.map((c) => c.variantId)),
      this.productsService.getVariantsByProductIds(productIds),
      Promise.all(productIds.map((id) => this.productsService.getProduct(id))),
    ]);
    const variantsById = new Map(variants.map((variant) => [variant.id, variant]));
    const productsById = new Map(products.flatMap((product) => (product ? [[product.id, product]] : [])));
    const siblingsByProduct = new Map<string, ProductVariant[]>();
    for (const variant of siblings) {
      siblingsByProduct.set(variant.productId, [
        ...(siblingsByProduct.get(variant.productId) ?? []),
        variant,
      ]);
    }
    // Refuse before any per-component work, in definition order, so the named
    // component is deterministic.
    for (const component of definition.components) {
      if (!variantsById.has(component.variantId) || !productsById.has(component.productId)) {
        throw new OfferBuilderValidationException([
          {
            field: 'productSet',
            code: 'NOT_FOUND',
            message: `Bundle component variant ${component.variantId} (product ${component.productId}) not found`,
          },
        ]);
      }
    }
    return Promise.all(
      definition.components.map(async (component): Promise<OfferProductSetComponent> => {
        const componentVariant = variantsById.get(component.variantId) as ProductVariant;
        const componentProduct = productsById.get(component.productId) as Product;
        const barcode = componentVariant.ean ?? componentVariant.gtin ?? null;
        const existingOfferExternalId =
          (liveCounts.get(component.variantId) ?? 0) > 0
            ? await this.findLiveOfferExternalId(input.connectionId, component.variantId)
            : undefined;
        const own = existingOfferExternalId
          ? {}
          : await this.resolveInlineComponentFields(
              input,
              ctx,
              componentVariant,
              component.productId,
              barcode
            );
        return {
          variantId: component.variantId,
          productId: component.productId,
          quantity: component.quantity,
          ...(component.giftSlot ? { giftSlot: true } : {}),
          name: componentProduct.name,
          barcode,
          imageUrls:
            resolveVariantDefaultImages(
              componentVariant,
              siblingsByProduct.get(component.productId) ?? [],
              componentProduct.images
            ) ?? [],
          ...(componentProduct.gpsr ? { gpsr: componentProduct.gpsr } : {}),
          ...(existingOfferExternalId ? { existingOfferExternalId } : {}),
          ...own,
        };
      })
    );
  }

  /**
   * External id of a variant's live offer on the connection, skipping
   * refused-creation ones. The query already filters by connection AND variant;
   * pages are walked until a live one is found or the set is exhausted, so there
   * is no silent bound.
   */
  private async findLiveOfferExternalId(
    connectionId: string,
    variantId: string
  ): Promise<string | undefined> {
    const dead = new Set(
      await this.offerMappings.findDeadFailedCreationOfferIds(connectionId, variantId)
    );
    const limit = 50;
    for (let offset = 0; ; offset += limit) {
      const page = await this.offerMappings.findMappingPage(
        { connectionId, internalId: variantId },
        { limit, offset }
      );
      const live = page.items.find((mapping) => !dead.has(mapping.externalId));
      if (live) {
        return live.externalId;
      }
      if (page.items.length < limit || offset + limit >= page.total) {
        return undefined;
      }
    }
  }

  /**
   * The component's own destination category and product-section parameters,
   * resolved the way an ordinary variant's are. Failures degrade to "nothing
   * resolved" so the adapter can refuse that component by name.
   */
  private async resolveInlineComponentFields(
    input: BuildCreateOfferCommandInput,
    ctx: {
      masterConnectionId: string;
      productMaster: ProductMasterPort;
      borrowedTaxonomy: TaxonomyOwner | undefined;
    },
    variant: ProductVariant,
    productId: string,
    barcode: string | null
  ): Promise<{ categoryId?: string; parameters?: OfferParameter[] }> {
    try {
      const masterProduct = await ctx.productMaster.getProduct(productId);
      const categoryId = await this.resolveCategory(
        { ...input, overrides: undefined },
        barcode,
        masterProduct.categories,
        { borrowedTaxonomy: ctx.borrowedTaxonomy, sourceConnectionId: ctx.masterConnectionId }
      );
      if (!categoryId) {
        return {};
      }
      const projection = await this.attributeProjection.project({
        sourceConnectionId: ctx.masterConnectionId,
        destinationConnectionId: input.connectionId,
        destinationCategoryId: categoryId,
        attributes: variant.attributes ?? {},
        metadata: buildProjectionMetadata(masterProduct, variant, barcode),
        ...(ctx.borrowedTaxonomy ? { borrowedTaxonomy: ctx.borrowedTaxonomy } : {}),
      });
      const parameters = projection.parameters.filter((p) => p.section === 'product');
      return { categoryId, ...(parameters.length > 0 ? { parameters } : {}) };
    } catch (error) {
      this.logger.warn(
        `Bundle component ${variant.id}: could not resolve its own category/parameters (${(error as Error).message})`
      );
      return {};
    }
  }

  /**
   * The product's GPSR declaration: the live master read first, because that
   * is what every other field of the offer comes from; the stored catalogue
   * projection only when the live read did not report GPSR at all (a master
   * that does not model it, or whose GPSR reference read failed this time).
   * The fallback is best-effort - an offer is still buildable from the
   * destination's own defaults, so a failed read is logged, never raised.
   */
  private async resolveProductGpsr(
    product: Product,
    internalProductId: string
  ): Promise<ProductGpsr | undefined> {
    if (product.gpsr !== undefined) {
      return product.gpsr ?? undefined;
    }
    try {
      const stored = await this.productsService.getProduct(internalProductId);
      return stored?.gpsr ?? undefined;
    } catch (error) {
      this.logger.warn(
        `GPSR fallback read failed for product=${internalProductId}; the offer uses the ` +
          `destination's own defaults: ${error instanceof Error ? error.message : String(error)}`
      );
      return undefined;
    }
  }

  /**
   * Pure helper (#1065): build the platform-neutral grouping hint for a sibling
   * of a multi-variant product. Returns `undefined` for single-variant / simple
   * products (`siblingCount <= 1`) so they list standalone. The `groupId` is the
   * parent product id — the natural, stable, already-loaded anchor every sibling
   * shares (no new identifier-mapping row).
   */
  private resolveVariantGroup(
    variant: ProductVariant,
    siblingCount: number
  ): OfferVariantGroup | undefined {
    if (siblingCount <= 1) {
      return undefined;
    }
    return {
      groupId: variant.productId,
      attributes: flattenAttributes(variant.attributes),
    };
  }

  private async resolveCategory(
    input: BuildCreateOfferCommandInput,
    barcode: string | null,
    sourceCategoryIds: string[] | undefined,
    taxonomy: { borrowedTaxonomy?: TaxonomyOwner; sourceConnectionId: string }
  ): Promise<string | null> {
    if (input.overrides?.categoryId) {
      return input.overrides.categoryId;
    }
    const hasSourceCategories = sourceCategoryIds != null && sourceCategoryIds.length > 0;
    // Nothing to resolve from: no override, no barcode, no source categories.
    if (!barcode && !hasSourceCategories) {
      return null;
    }
    const result = await this.categoryResolution.resolveCategory({
      connectionId: input.connectionId,
      barcode,
      // Only include when present so the call shape stays minimal (the chain
      // treats an absent list the same as an empty one).
      ...(hasSourceCategories ? { sourceCategoryIds } : {}),
      // #1045 — borrowed-taxonomy reuse + source-store scoping for the mapping step.
      ...(taxonomy.borrowedTaxonomy ? { borrowedTaxonomy: taxonomy.borrowedTaxonomy } : {}),
      sourceConnectionId: taxonomy.sourceConnectionId,
    });
    return result.destinationCategoryId;
  }

  /**
   * Project the variant's attributes, merge with operator-picked params, and
   * apply Gate 2 (offer-section required params). Returns the merged neutral
   * `OfferParameter[]` for `command.parameters`; the adapter is the sole shaper.
   */
  private async buildOfferParameters(
    input: BuildCreateOfferCommandInput,
    sourceConnectionId: string,
    destinationCategoryId: string,
    attributes: Record<string, string>,
    borrowedTaxonomy: TaxonomyOwner | undefined,
    metadata: AttributeProjectionMetadata,
    destination: OfferManagerPort
  ): Promise<OfferParameter[]> {
    const projection = await this.attributeProjection.project({
      sourceConnectionId,
      destinationConnectionId: input.connectionId,
      destinationCategoryId,
      attributes,
      // #1841 — product-derived metadata for operator place-value / scope rules.
      metadata,
      // #1045 — reuse the owner's attribute mappings for a borrows destination.
      ...(borrowedTaxonomy ? { borrowedTaxonomy } : {}),
    });

    const operatorParameters = this.normalizeOperatorParameters(input.overrides);

    // Gate 2 — offer-section required params only. Product-section required
    // params are deferred to the adapter / marketplace (Allegro catalog-card
    // inheritance, #431/#808; bulk self-link, #824). An operator-supplied
    // offer-section param satisfies the requirement, so exclude those ids.
    const operatorOfferIds = new Set(
      operatorParameters.filter((p) => p.section === 'offer').map((p) => p.id)
    );

    // #1934/F1 — a required offer-section param the ADAPTER derives from a
    // neutral command field is not missing, so it must not block. Allegro's
    // "Stan" (11323) is synthesised from `command.condition`, which this
    // builder always sets (defaulting to 'new') a few lines below — yet the
    // gate ran first, saw it unresolved, and rejected every offer whose
    // operator had never hand-mapped a parameter the wizard never showed them.
    // The adapter declares these because the neutral → wire mapping is its own;
    // core does not know which platform id means "condition".
    const adapterSuppliedIds = isAdapterSuppliedParametersReader(destination)
      ? new Set(
          destination.getAdapterSuppliedParameterIds({ condition: input.condition ?? 'new' })
        )
      : new Set<string>();

    const blockingRequired = projection.unresolvedRequired.filter(
      (param) =>
        param.section === 'offer' &&
        !operatorOfferIds.has(param.id) &&
        !adapterSuppliedIds.has(param.id)
    );
    if (blockingRequired.length > 0) {
      throw new OfferBuilderValidationException(
        blockingRequired.map((param) => ({
          field: `parameters.${param.name}`,
          code: 'PARAMETER_REQUIRED',
          message: `Required offer parameter "${param.name}" (id=${param.id}) has no resolvable value; map the source attribute or supply it explicitly`,
        }))
      );
    }

    if (projection.unmappedSourceKeys.length > 0) {
      this.logger.warn(
        `Omitting ${projection.unmappedSourceKeys.length} unmapped source attribute(s) for variant=${input.internalVariantId} connection=${input.connectionId}: ${projection.unmappedSourceKeys.join(', ')}`
      );
    }

    // Operator-picked params win over projected by id.
    const byId = new Map<string, OfferParameter>();
    for (const p of projection.parameters) byId.set(p.id, p);
    for (const p of operatorParameters) byId.set(p.id, p);
    return Array.from(byId.values());
  }

  /**
   * Resolve operator-supplied neutral parameters (#1071): prefer the neutral
   * `overrides.parameters`; for pre-migration persisted snapshots that still
   * carry params under `platformParams.{parameters,productParameters}`, hoist
   * them to the neutral shape so retrying an old failed record neither loses
   * params nor newly trips Gate 2. The fallback is transitional — removable
   * once such records age out.
   */
  private normalizeOperatorParameters(
    overrides: CreateOfferOverrides | undefined
  ): OfferParameter[] {
    if (overrides?.parameters && overrides.parameters.length > 0) {
      return overrides.parameters;
    }
    const platformParams = overrides?.platformParams;
    if (!platformParams) return [];
    const out: OfferParameter[] = [];
    this.appendLegacyParams(out, platformParams['parameters'], 'offer');
    this.appendLegacyParams(out, platformParams['productParameters'], 'product');
    return out;
  }

  /** Narrow a legacy `platformParams` wire array into neutral `OfferParameter`s. */
  private appendLegacyParams(
    out: OfferParameter[],
    raw: unknown,
    section: OfferParameter['section']
  ): void {
    if (!Array.isArray(raw)) return;
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null) continue;
      const e = entry as {
        id?: unknown;
        values?: unknown;
        valuesIds?: unknown;
        rangeValue?: unknown;
      };
      if (typeof e.id !== 'string' || e.id === '') continue;
      const param: OfferParameter = { id: e.id, section };
      if (Array.isArray(e.values) && e.values.every((v) => typeof v === 'string')) {
        param.values = e.values as string[];
      }
      if (Array.isArray(e.valuesIds) && e.valuesIds.every((v) => typeof v === 'string')) {
        param.valuesIds = e.valuesIds as string[];
      }
      if (e.rangeValue !== null && typeof e.rangeValue === 'object') {
        const r = e.rangeValue as { from?: unknown; to?: unknown };
        if (typeof r.from === 'string' && typeof r.to === 'string') {
          param.rangeValue = { from: r.from, to: r.to };
        }
      }
      out.push(param);
    }
  }

  /**
   * Resolve `command.price`. An explicit `input.price` always wins (per-item
   * operator/UI-resolved price, e.g. the bulk wizard's client-side pricing
   * policy) and is used verbatim — no rule applies to it. Otherwise falls back
   * to the variant's own master price (siblings of a multi-variant product can
   * differ, #4039), then to the product price when the variant carries none,
   * run through the connection's pricing-resolution
   * rule (#1843, `pricing-rule.types.ts`) — markup/margin formula + rounding.
   * A connection with no configured rule is untouched (`applyPricingRule`
   * returns the master price unchanged), preserving the pre-#1843 passthrough.
   */
  private resolvePrice(
    input: BuildCreateOfferCommandInput,
    product: { price: number | null; currency: string | null },
    variant: { price?: number },
    connectionConfig: Parameters<typeof readPricingRule>[0],
    issues: OfferBuilderValidationIssue[]
  ): { amount: number; currency: string } | null {
    if (input.price) {
      return input.price;
    }
    const amount = variant.price ?? product.price;
    const currency = product.currency;
    if (typeof amount !== 'number') {
      issues.push({
        field: 'price.amount',
        code: 'REQUIRED',
        message:
          'Price amount could not be resolved from input or master product; provide input.price explicitly',
      });
      return null;
    }
    // Marketplaces reject non-positive prices; distinguish "missing" from "zero/negative"
    // so the caller can see which fix is needed.
    if (amount <= 0) {
      issues.push({
        field: 'price.amount',
        code: 'NON_POSITIVE',
        message: `Master product price (${amount}) is not a positive value; provide input.price explicitly`,
      });
      return null;
    }
    if (!currency) {
      issues.push({
        field: 'price.currency',
        code: 'REQUIRED',
        message:
          'Currency could not be resolved from input or master product; provide input.price explicitly',
      });
      return null;
    }
    const resolvedAmount = applyPricingRule(amount, readPricingRule(connectionConfig));
    if (resolvedAmount <= 0) {
      issues.push({
        field: 'price.amount',
        code: 'NON_POSITIVE',
        message: `Resolved price (${resolvedAmount}) from the connection's pricing rule is not a positive value; provide input.price explicitly or adjust the pricing rule`,
      });
      return null;
    }
    return { amount: resolvedAmount, currency };
  }


}

/**
 * Flatten a variant's `attributes` map (#1065) into the neutral distinguishing
 * axes array. Drops empty names/values (no `trim` — a deliberately-set single
 * space is preserved) and sorts by name so two runs of the same variant produce
 * a byte-identical command (idempotency-friendly). Pure (no I/O). A `null`
 * attributes map yields `[]` — the group ref alone groups siblings; the axes
 * only label the selectable options.
 *
 * Attribute strings are externally-sourced (PrestaShop combinations, etc.) and
 * pass through verbatim into the adapter request body only — never a path /
 * query / SQL / log surface. v1 applies no length/cardinality bound (the
 * body-only destination contains the blast radius; Erli validates size
 * server-side).
 */
/**
 * Slugify a product-feature name into a stable id (#1096 F2): lowercase, collapse
 * runs of non-alphanumerics to a single `-`, and trim leading/trailing `-`. Pure.
 * The slug feeds a body-only `externalAttributes[].id` — never a path/query/SQL
 * surface — so no length/charset bound beyond this normalisation is applied. A
 * name that slugs to empty (all-punctuation) yields `''`; the adapter still emits
 * the entry keyed by its `name`.
 */
function slugifyFeatureName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

