/**
 * Packing steps form schema (#4363)
 *
 * At most nine steps (keys 1-9 at the bench), each 1-120 characters. Mirrors the
 * server's `normalizePackingSteps`; the server is still the authority.
 *
 * @module features/products/components
 */
import { z } from 'zod';

export const PACKING_STEPS_MAX = 9;
export const PACKING_STEP_TEXT_MAX = 120;

export const packingStepsSchema = z.object({
  steps: z
    .array(
      z.object({
        text: z
          .string()
          .trim()
          .min(1, 'Write the step or remove it.')
          .max(PACKING_STEP_TEXT_MAX, `At most ${String(PACKING_STEP_TEXT_MAX)} characters.`),
      })
    )
    .max(PACKING_STEPS_MAX, `At most ${String(PACKING_STEPS_MAX)} steps.`),
});

export type PackingStepsFormValues = z.input<typeof packingStepsSchema>;
export type PackingStepsFormSubmission = z.output<typeof packingStepsSchema>;
