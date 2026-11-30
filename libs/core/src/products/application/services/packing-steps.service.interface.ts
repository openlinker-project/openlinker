/**
 * Packing Steps Service Interface (#4370)
 *
 * @module libs/core/src/products/application/services
 */
import type { PackingStep } from '../../domain/types/packing-step.types';

export interface IPackingStepsService {
  /** @throws {InvalidPackingStepsError} @throws {Error} when the product does not exist. */
  setProductSteps(productId: string, steps: unknown): Promise<PackingStep[]>;
  /** @throws {InvalidPackingStepsError} @throws {Error} when the variant does not exist. */
  setVariantSteps(variantId: string, steps: unknown): Promise<PackingStep[]>;
  getProductSteps(productId: string): Promise<PackingStep[] | null>;
  getVariantSteps(variantId: string): Promise<PackingStep[] | null>;
  /** The effective steps per variant id (variant overrides product); variants with none are absent. */
  resolveForVariants(variantIds: readonly string[]): Promise<Map<string, readonly PackingStep[]>>;
}
