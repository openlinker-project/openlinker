/**
 * Packing Steps Service (#4370)
 *
 * Stores and resolves the office's per-product packing steps. Validation is the
 * pure `normalizePackingSteps`; persistence is the two repositories' narrow
 * writers, which are the ONLY writers of the column (a master sync never touches it).
 *
 * @module libs/core/src/products/application/services
 */
import { Inject, Injectable } from '@nestjs/common';

import { ProductNotFoundError } from '../../domain/exceptions/product-not-found.error';
import { ProductVariantNotFoundError } from '../../domain/exceptions/product-variant-not-found.error';
import {
  normalizePackingSteps,
  resolvePackingSteps,
  type PackingStep,
} from '../../domain/types/packing-step.types';
import {
  PRODUCT_REPOSITORY_TOKEN,
  PRODUCT_VARIANT_REPOSITORY_TOKEN,
} from '../../products.tokens';
import type { ProductRepositoryPort } from '../../domain/ports/product-repository.port';
import type { ProductVariantRepositoryPort } from '../../domain/ports/product-variant-repository.port';
import type { IPackingStepsService } from './packing-steps.service.interface';

@Injectable()
export class PackingStepsService implements IPackingStepsService {
  constructor(
    @Inject(PRODUCT_REPOSITORY_TOKEN) private readonly products: ProductRepositoryPort,
    @Inject(PRODUCT_VARIANT_REPOSITORY_TOKEN) private readonly variants: ProductVariantRepositoryPort
  ) {}

  async setProductSteps(productId: string, steps: unknown): Promise<PackingStep[]> {
    const normalized = normalizePackingSteps(steps);
    if (!(await this.products.setPackingSteps(productId, normalized))) {
      throw new ProductNotFoundError(productId);
    }
    return normalized;
  }

  async setVariantSteps(productId: string, variantId: string, steps: unknown): Promise<PackingStep[]> {
    const normalized = normalizePackingSteps(steps);
    if (!(await this.belongsTo(productId, variantId))) throw new ProductVariantNotFoundError(variantId);
    if (!(await this.variants.setPackingSteps(variantId, normalized))) {
      throw new ProductVariantNotFoundError(variantId);
    }
    return normalized;
  }

  getProductSteps(productId: string): Promise<PackingStep[] | null> {
    return this.products.getPackingSteps(productId);
  }

  async getVariantSteps(productId: string, variantId: string): Promise<PackingStep[] | null> {
    if (!(await this.belongsTo(productId, variantId))) return null;
    return await this.variants.getPackingSteps(variantId);
  }

  /** The route names a product and a variant; a variant of another product is not found. */
  private async belongsTo(productId: string, variantId: string): Promise<boolean> {
    const variant = await this.variants.findById(variantId);
    return variant !== null && variant.productId === productId;
  }

  async resolveForVariants(
    variantIds: readonly string[]
  ): Promise<Map<string, readonly PackingStep[]>> {
    const rows = await this.variants.findPackingStepsForVariants(variantIds);
    const resolved = new Map<string, readonly PackingStep[]>();
    for (const [variantId, row] of rows) {
      const steps = resolvePackingSteps(row.variantSteps, row.productSteps);
      if (steps.length > 0) resolved.set(variantId, steps);
    }
    return resolved;
  }
}
