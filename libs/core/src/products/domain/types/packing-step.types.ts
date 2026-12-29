/**
 * Packing steps (#4370)
 *
 * "Do this before the box closes" instructions an office stores once per product
 * (or per variant, where a variant needs different ones): wrap it, add the
 * charger, check the seal. The bench shows them under the product and refuses a
 * scan until each is ticked.
 *
 * OpenLinker-owned: no master sync reads or writes them, and the master upsert
 * never carries the column, so a product sync cannot overwrite what the office
 * typed. A variant's non-empty list overrides its product's.
 *
 * @module libs/core/src/products/domain/types
 */
export interface PackingStep {
  readonly text: string;
}

/** Keys 1-9 on the bench, so nine is the ceiling. */
export const PACKING_STEPS_MAX = 9;
export const PACKING_STEP_TEXT_MAX = 120;

export class InvalidPackingStepsError extends Error {
  constructor(public readonly reason: 'too-many' | 'empty-text' | 'text-too-long' | 'not-a-list') {
    super(`Invalid packing steps: ${reason}`);
    this.name = 'InvalidPackingStepsError';
  }
}

/**
 * Trim and validate an untrusted list. Pure: the DTO layer, the service and the
 * tests all state the rule once, here.
 *
 * @throws {InvalidPackingStepsError} more than nine steps, an empty step, or one
 *   over {@link PACKING_STEP_TEXT_MAX} characters.
 */
export function normalizePackingSteps(input: unknown): PackingStep[] {
  if (!Array.isArray(input)) throw new InvalidPackingStepsError('not-a-list');
  if (input.length > PACKING_STEPS_MAX) throw new InvalidPackingStepsError('too-many');
  return input.map((entry) => {
    const raw =
      typeof entry === 'object' && entry !== null ? (entry as { text?: unknown }).text : undefined;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text.length === 0) throw new InvalidPackingStepsError('empty-text');
    if (text.length > PACKING_STEP_TEXT_MAX) throw new InvalidPackingStepsError('text-too-long');
    return { text };
  });
}

/** A variant's own steps when it has any, else the product's. */
export function resolvePackingSteps(
  variantSteps: readonly PackingStep[],
  productSteps: readonly PackingStep[]
): readonly PackingStep[] {
  return variantSteps.length > 0 ? variantSteps : productSteps;
}
