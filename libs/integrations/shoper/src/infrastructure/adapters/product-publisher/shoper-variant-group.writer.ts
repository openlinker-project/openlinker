/**
 * Shoper Variant Group Writer (#4731)
 *
 * Writes one variant of a product with choices: ONE Shoper product per
 * `variantGroup.groupId` (the parent) and one `product-stocks` row per variant.
 *
 * Order of writes, chosen so a failure never leaves a product that a buyer can
 * see but not buy:
 *   1. The options are resolved first (`ShoperVariantOptionResolver`), before any
 *      product write, because that is where a publish is most likely refused.
 *   2. A NEW parent is created hidden (`active: 0`), bound to the option group,
 *      with no code, no EAN and a stock of 0 on its base row: the base row of a
 *      product with variants cannot be bought, and a code there would collide
 *      with the variant's own. An existing parent gets its content updated.
 *   3. The variant's stock row is created (`extended: 1`, `price_type: 1`), read
 *      back to prove Shoper kept its options, then switched on (`active: 1`):
 *      Shoper creates a variant row inactive. If the row cannot be written, a
 *      parent created in step 2 is deleted again.
 *   4. A new parent is made visible only after its first variant exists.
 *
 * `keepShopState` (#4710): the stock level and the `active` flags are written only
 * on a record this call creates. An existing parent gets its CURRENT visibility
 * sent back (read just before), so the result does not depend on how Shoper
 * treats an omitted flag; an existing row gets no `stock` and no `active` at all.
 *
 * A variant whose choice matches a row the parent already has (a retry after a
 * create whose answer was lost) takes that row over instead of adding a second
 * one, unless another OpenLinker variant is already mapped to it: two variants
 * with the same choices are refused before any write.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/product-publisher
 */
import { CORE_ENTITY_TYPE, type Connection, type IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { ProductPublishTargetNotFoundException, type PublishProductCommand } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

import { ShoperApiError } from '../../../domain/exceptions/shoper-api.error';
import { parseShoperShopId } from '../../../domain/policies/shoper-variant-id.policy';
import type { ShoperStock } from '../../../domain/types/shoper-api.types';
import type {
  ShoperProductTranslationWrite,
  ShoperProductWriteBody,
} from '../../../domain/types/shoper-product-write.types';
import type {
  ShoperVariantChoice,
  ShoperVariantOptionResolution,
  ShoperVariantParentRead,
  ShoperVariantStockFields,
  ShoperVariantStockInsertBody,
  ShoperVariantStockRead,
} from '../../../domain/types/shoper-variant-write.types';
import type { ShoperHttpClient } from '../../http/shoper-http-client';
import { fetchShoperStocks } from '../../http/shoper-stocks';
import {
  buildShoperVariantStockFields,
  isSameShoperStockChoice,
  readShoperActiveFlag,
  readShoperVariantChoices,
} from '../../mappers/shoper-variant-write.mapper';
import { reasonOf, shoperPublishRefusal, toShoperPublishError } from './shoper-publish-errors';
import type { ShoperVariantOptionResolver } from './shoper-variant-option.resolver';

const PRODUCTS_PATH = '/products';
const STOCKS_PATH = '/product-stocks';
const SHOPER_NUMERIC_ID = /^\d+$/;

export interface ShoperVariantWriteContext {
  readonly language: string;
  readonly warehousesEnabled: boolean;
}

export interface ShoperVariantWriteResult {
  readonly productId: string;
  readonly stockId: string;
  /** Whether this call created the parent product. */
  readonly productCreated: boolean;
  /** The parent's visibility after the write, when it is known. */
  readonly active: 0 | 1 | null;
  readonly warnings: string[];
}

export class ShoperVariantGroupWriter {
  private readonly logger = new Logger(ShoperVariantGroupWriter.name);

  constructor(
    private readonly client: ShoperHttpClient,
    private readonly resolver: ShoperVariantOptionResolver,
    private readonly identifierMapping: IdentifierMappingPort | undefined,
    private readonly connection: Connection,
    private readonly adapterKey: string,
  ) {}

  /**
   * @param productBody the product content (`translations`, categories,
   *   attributes) without a `stock` part; the parent's base row is this writer's.
   */
  async write(
    cmd: PublishProductCommand,
    ctx: ShoperVariantWriteContext,
    productBody: ShoperProductWriteBody,
  ): Promise<ShoperVariantWriteResult> {
    const choices = this.readChoices(cmd);
    const keep = cmd.keepShopState === true;
    const warnings: string[] = [];

    const variantRef = parseShoperShopId(cmd.externalProductId);
    let parentId = this.readParentId(cmd);
    let parentFromVariant = false;
    if (variantRef?.stockId !== undefined) {
      if (parentId === null) {
        // The variant is mapped but its parent is not (a mapping write that failed):
        // its own id names the product, so the product is not created a second time.
        parentId = variantRef.productId;
        parentFromVariant = true;
      } else if (variantRef.productId !== parentId) {
        // The variant row belongs to another product than the one mapped as its parent.
        throw new ProductPublishTargetNotFoundException(this.adapterKey, String(cmd.externalProductId));
      }
    }

    const parent = parentId === null ? null : await this.readParent(parentId, parentFromVariant, cmd);
    const boundGroupId = parent === null ? null : readGroupId(parent);
    if (parent !== null && boundGroupId === null && (parent.options?.length ?? 0) > 0) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_variant_group_unbound',
        `Shoper product ${parentId} has variants but no option group, so OpenLinker cannot add this variant to it. ` +
          'Bind the product to an option group in Shoper, or delete the product in Shoper and publish again.',
      );
    }

    if (parentId === null) {
      // Checked before the options are resolved, which may already create some.
      this.assertCanCreateParent(cmd, productBody);
    }
    const resolution = await this.resolver.resolve({ choices, language: ctx.language, boundGroupId });
    warnings.push(...resolution.warnings);

    let stockId = variantRef?.stockId ?? null;
    let stockFromMapping = stockId !== null;
    if (parentId !== null && stockId === null) {
      stockId = await this.findRowWithChoice(parentId, resolution, cmd, choices);
      stockFromMapping = false;
    }

    let productCreated = false;
    let active: 0 | 1 | null;
    if (parentId === null) {
      parentId = await this.createParent(cmd, ctx, productBody, resolution);
      productCreated = true;
      active = 0;
    } else {
      const bindGroupId = boundGroupId === null ? resolution.groupId : null;
      active = await this.updateParent(cmd, ctx, productBody, parentId, parent, bindGroupId);
    }

    try {
      if (stockId !== null) {
        await this.updateRow(cmd, ctx, parentId, stockId, stockFromMapping, resolution, choices, keep);
      } else {
        stockId = await this.createRow(cmd, ctx, parentId, resolution, choices, warnings);
      }
    } catch (error) {
      if (productCreated) {
        await this.removeProduct(parentId);
      }
      throw error;
    }

    if (productCreated && cmd.status === 'published') {
      try {
        await this.client.put(`${PRODUCTS_PATH}/${encodeURIComponent(parentId)}`, {
          translations: { [ctx.language]: { active: 1 } },
        });
        active = 1;
      } catch (error) {
        warnings.push(
          `The product was created in Shoper but could not be made visible (${reasonOf(error)}). ` +
            'Publish again, or switch it on in the Shoper panel.',
        );
      }
    }

    return { productId: parentId, stockId, productCreated, active, warnings };
  }

  /**
   * A variant row whose product now has no other variant (the publish carries no
   * `variantGroup`): the product's content and the row's own fields are updated and
   * its choice is left as it is, so it does not become a second product.
   */
  async writeLoneVariant(
    cmd: PublishProductCommand,
    ctx: ShoperVariantWriteContext,
    productBody: ShoperProductWriteBody,
    ref: { readonly productId: string; readonly stockId: string },
  ): Promise<ShoperVariantWriteResult> {
    const parent = await this.readParent(ref.productId, true, cmd);
    const active = await this.updateParent(cmd, ctx, productBody, ref.productId, parent, null);
    await this.updateRow(cmd, ctx, ref.productId, ref.stockId, true, null, [], cmd.keepShopState === true);
    return { productId: ref.productId, stockId: ref.stockId, productCreated: false, active, warnings: [] };
  }

  private readChoices(cmd: PublishProductCommand): readonly ShoperVariantChoice[] {
    const read = readShoperVariantChoices(cmd.variantGroup ?? { groupId: '', attributes: [], groupAttributeValues: {} });
    if (!read.ok) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_variant_choice_missing',
        `Shoper needs one value for every choice of a product with variants, but ${read.problem}. ` +
          'Complete the variant attributes in the catalogue and publish again.',
      );
    }
    return read.choices;
  }

  private readParentId(cmd: PublishProductCommand): string | null {
    const raw = cmd.variantGroup?.externalParentProductId;
    if (raw === null || raw === undefined || raw === '') {
      return null;
    }
    const parsed = parseShoperShopId(raw);
    if (parsed === null || parsed.stockId !== undefined) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_parent_id_invalid',
        `The Shoper product linked to this product (${raw}) is not a Shoper product id. ` +
          'Remove the link and publish again.',
      );
    }
    return parsed.productId;
  }

  /** The parent as Shoper holds it now. A 404 is the stale mapping core repairs. */
  private async readParent(
    parentId: string,
    fromVariant: boolean,
    cmd: PublishProductCommand,
  ): Promise<ShoperVariantParentRead> {
    try {
      const { data } = await this.client.get<ShoperVariantParentRead | null>(
        `${PRODUCTS_PATH}/${encodeURIComponent(parentId)}`,
      );
      return data ?? {};
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        // A parent taken from the variant's own id is that variant's stale record.
        const stale = fromVariant ? String(cmd.externalProductId) : parentId;
        throw new ProductPublishTargetNotFoundException(this.adapterKey, stale);
      }
      throw toShoperPublishError(error, parentId, this.adapterKey);
    }
  }

  /**
   * The parent's variant row that already carries this choice, if any, so a retry
   * after a lost create answer takes it over. A row already mapped to ANOTHER
   * variant is refused: two catalogue variants with the same choices cannot both
   * be one Shoper variant.
   */
  private async findRowWithChoice(
    parentId: string,
    resolution: ShoperVariantOptionResolution,
    cmd: PublishProductCommand,
    choices: readonly ShoperVariantChoice[],
  ): Promise<string | null> {
    const rows = await fetchShoperStocks(this.client, parentId, (count) =>
      this.logger.warn(
        `Shoper returned ${count} stock row(s) of other products for product ${parentId} ` +
          `(connection ${this.connection.id}); they were ignored`,
      ),
    );
    const same = rows.find((row: ShoperStock) => isSameShoperStockChoice(row.options, resolution.options));
    if (same === undefined) {
      return null;
    }
    const stockId = String(same.stock_id);
    const mapped =
      this.identifierMapping === undefined
        ? undefined
        : await this.identifierMapping.getInternalId(CORE_ENTITY_TYPE.ShopProductVariant, stockId, this.connection.id);
    if (mapped === undefined || (mapped !== null && mapped !== cmd.internalVariantId)) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_variant_choice_already_used',
        `Shoper product ${parentId} already has a variant with the choices ${choicesText(choices)} ` +
          `(stock ${stockId}), which belongs to another catalogue variant. Give the two variants different ` +
          'values in the catalogue, then publish again.',
      );
    }
    return stockId;
  }

  private assertCanCreateParent(cmd: PublishProductCommand, productBody: ShoperProductWriteBody): void {
    if ((cmd.content?.title ?? '').trim().length === 0) {
      throw shoperPublishRefusal(this.adapterKey, 'shoper_name_required', 'Shoper needs a product name to create a product.');
    }
    if (productBody.category_id === undefined) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_category_required',
        'Shoper needs a category to create a product. Choose a destination category for this publish.',
      );
    }
  }

  private async createParent(
    cmd: PublishProductCommand,
    ctx: ShoperVariantWriteContext,
    productBody: ShoperProductWriteBody,
    resolution: ShoperVariantOptionResolution,
  ): Promise<string> {
    const translation: ShoperProductTranslationWrite = { ...productBody.translations[ctx.language], active: 0 };
    const baseRow: NonNullable<ShoperProductWriteBody['stock']> = { price: cmd.price.amount };
    if (!ctx.warehousesEnabled) {
      baseRow.stock = 0;
    }
    if (cmd.weight !== undefined) {
      baseRow.weight = cmd.weight;
    }
    const body: ShoperProductWriteBody & { group_id: number } = {
      ...productBody,
      translations: { ...productBody.translations, [ctx.language]: translation },
      stock: baseRow,
      group_id: Number(resolution.groupId),
    };
    let data: unknown;
    try {
      ({ data } = await this.client.post<unknown>(PRODUCTS_PATH, body));
    } catch (error) {
      throw toShoperPublishError(error, null, this.adapterKey);
    }
    const id = String(data);
    if (!SHOPER_NUMERIC_ID.test(id)) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_create_answer_unreadable',
        'Shoper answered a product create without a product id. The product may have been created: ' +
          'check the shop before publishing again.',
      );
    }
    return id;
  }

  /** Content update of an existing parent; answers the visibility it holds afterwards, when known. */
  private async updateParent(
    cmd: PublishProductCommand,
    ctx: ShoperVariantWriteContext,
    productBody: ShoperProductWriteBody,
    parentId: string,
    parent: ShoperVariantParentRead | null,
    bindGroupId: string | null,
  ): Promise<0 | 1 | null> {
    const translation: ShoperProductTranslationWrite = { ...productBody.translations[ctx.language] };
    let active: 0 | 1 | null;
    if (cmd.keepShopState === true) {
      active = readShoperActiveFlag(parent?.translations?.[ctx.language]?.active);
      if (active === null) {
        delete translation.active;
      } else {
        translation.active = active;
      }
    } else {
      active = cmd.status === 'published' ? 1 : 0;
      translation.active = active;
    }
    const body: ShoperProductWriteBody & { group_id?: number } = {
      ...productBody,
      translations: { ...productBody.translations, [ctx.language]: translation },
    };
    delete body.stock;
    if (bindGroupId !== null) {
      body.group_id = Number(bindGroupId);
    }
    try {
      await this.client.put(`${PRODUCTS_PATH}/${encodeURIComponent(parentId)}`, body);
    } catch (error) {
      throw toShoperPublishError(error, parentId, this.adapterKey);
    }
    return active;
  }

  private async createRow(
    cmd: PublishProductCommand,
    ctx: ShoperVariantWriteContext,
    parentId: string,
    resolution: ShoperVariantOptionResolution,
    choices: readonly ShoperVariantChoice[],
    warnings: string[],
  ): Promise<string> {
    const body: ShoperVariantStockInsertBody = {
      product_id: Number(parentId),
      extended: 1,
      ...buildShoperVariantStockFields(cmd, { writeStock: true, warehousesEnabled: ctx.warehousesEnabled }),
      options: resolution.options,
    };
    let data: unknown;
    try {
      ({ data } = await this.client.post<unknown>(STOCKS_PATH, body));
    } catch (error) {
      throw toShoperPublishError(error, null, this.adapterKey);
    }
    const stockId = String(data);
    if (!SHOPER_NUMERIC_ID.test(stockId)) {
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_variant_create_answer_unreadable',
        'Shoper answered a variant create without a stock id. The variant may have been created; publishing ' +
          'again takes it over by its choices.',
      );
    }

    const row = await this.readRow(stockId);
    if (row === null || !isSameShoperStockChoice(row.options, resolution.options)) {
      await this.removeRow(stockId);
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_variant_options_not_saved',
        `Shoper did not save the choices ${choicesText(choices)} on the new variant, so it was removed again. ` +
          'Check that the product is bound to an option group with these stock options, then publish again.',
      );
    }

    try {
      await this.client.put(`${STOCKS_PATH}/${encodeURIComponent(stockId)}`, { active: 1 });
    } catch (error) {
      warnings.push(
        `The variant ${choicesText(choices)} was created in Shoper but could not be switched on ` +
          `(${reasonOf(error)}). Switch it on in the Shoper panel.`,
      );
    }
    return stockId;
  }

  private async updateRow(
    cmd: PublishProductCommand,
    ctx: ShoperVariantWriteContext,
    parentId: string,
    stockId: string,
    fromMapping: boolean,
    resolution: ShoperVariantOptionResolution | null,
    choices: readonly ShoperVariantChoice[],
    keep: boolean,
  ): Promise<void> {
    const target = fromMapping ? String(cmd.externalProductId) : null;
    const row = await this.readRow(stockId);
    if (row === null || String(row.product_id) !== parentId) {
      if (target !== null) {
        throw new ProductPublishTargetNotFoundException(this.adapterKey, target);
      }
      throw shoperPublishRefusal(
        this.adapterKey,
        'shoper_variant_row_unreadable',
        `The variant row ${stockId} of Shoper product ${parentId} could not be read back. Publish again.`,
      );
    }

    const fields: ShoperVariantStockFields = buildShoperVariantStockFields(cmd, {
      writeStock: !keep,
      warehousesEnabled: ctx.warehousesEnabled,
    });
    if (!keep) {
      fields.active = 1;
    }
    const choiceChanged = resolution !== null && !isSameShoperStockChoice(row.options, resolution.options);
    if (resolution !== null && choiceChanged) {
      fields.options = resolution.options;
    }
    try {
      await this.client.put(`${STOCKS_PATH}/${encodeURIComponent(stockId)}`, fields);
    } catch (error) {
      throw toShoperPublishError(error, target, this.adapterKey);
    }

    if (resolution !== null && choiceChanged) {
      const after = await this.readRow(stockId);
      if (after === null || !isSameShoperStockChoice(after.options, resolution.options)) {
        throw shoperPublishRefusal(
          this.adapterKey,
          'shoper_variant_choice_not_saved',
          `The choices of this variant changed to ${choicesText(choices)}, but Shoper did not save them on ` +
            `variant row ${stockId}. Change the variant's choices in the Shoper panel, or delete the variant ` +
            'in Shoper and publish again.',
        );
      }
    }
  }

  /** The row, or `null` when Shoper says it does not exist. Other failures propagate. */
  private async readRow(stockId: string): Promise<ShoperVariantStockRead | null> {
    try {
      const { data } = await this.client.get<ShoperVariantStockRead | null>(
        `${STOCKS_PATH}/${encodeURIComponent(stockId)}`,
      );
      return data;
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        return null;
      }
      throw error;
    }
  }

  private async removeRow(stockId: string): Promise<void> {
    try {
      await this.client.delete(`${STOCKS_PATH}/${encodeURIComponent(stockId)}`);
    } catch (error) {
      this.logger.warn(
        `Could not delete Shoper variant row ${stockId} whose choices were not saved ` +
          `(connection ${this.connection.id}): ${reasonOf(error)}. Delete it in the Shoper panel.`,
      );
    }
  }

  /** Deletes a parent this call created and could not finish, so a retry does not leave a second one. */
  private async removeProduct(productId: string): Promise<void> {
    try {
      await this.client.delete(`${PRODUCTS_PATH}/${encodeURIComponent(productId)}`);
    } catch (error) {
      this.logger.warn(
        `Could not delete hidden Shoper product ${productId} after its first variant failed ` +
          `(connection ${this.connection.id}): ${reasonOf(error)}. Delete it in the Shoper panel.`,
      );
    }
  }
}

/** The option group a product is bound to, or `null` for none (`0` / empty). */
function readGroupId(parent: ShoperVariantParentRead): string | null {
  const raw = parent.group_id;
  const id = raw === null || raw === undefined ? '' : String(raw);
  return SHOPER_NUMERIC_ID.test(id) && id !== '0' ? id : null;
}

function choicesText(choices: readonly ShoperVariantChoice[]): string {
  return choices.map((c) => `${c.axis}: ${c.value}`).join(', ');
}
