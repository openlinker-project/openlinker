/**
 * Packing Steps Service Interface (#4370)
 *
 * @module libs/core/src/products/application/services
 */
import type { PackingStep } from '../../domain/types/packing-step.types';

export interface IPackingStepsService {
  /** @throws {InvalidPackingStepsError} @throws {ProductNotFoundError} when the product does not exist. */
  setProductSteps(productId: string, steps: unknown): Promise<PackingStep[]>;
  /**
   * @throws {InvalidPackingStepsError}
   * @throws {ProductVariantNotFoundError} when the variant does not exist or belongs to another product.
   */
  setVariantSteps(productId: string, variantId: string, steps: unknown): Promise<PackingStep[]>;
  getProductSteps(productId: string): Promise<PackingStep[] | null>;
  /** `null` when the variant does not exist or belongs to another product. */
  getVariantSteps(productId: string, variantId: string): Promise<PackingStep[] | null>;
  /** The effective steps per variant id (variant overrides product); variants with none are absent. */
  resolveForVariants(variantIds: readonly string[]): Promise<Map<string, readonly PackingStep[]>>;
}
