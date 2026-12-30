/**
 * Automatic shipping labels - form schema (#2729)
 *
 * The parcel is validated by the mappings feature's `validateDraft`, the rule the
 * Shipping step and the routing rules use, so one parcel cannot be valid on one
 * screen and refused on another.
 *
 * An EMPTY weight is deliberately not an error. When every product carries its
 * own weight no fallback is needed, and refusing to save would block a valid
 * setup; the form says what an empty one means instead.
 *
 * @module apps/web/src/features/auto-dispatch/components
 */
import { z } from 'zod';

import { validateDraft } from '../../mappings';
import { AutoDispatchTriggerValues } from '../api/auto-dispatch.types';

export const automaticLabelsSchema = z.object({
  enabled: z.boolean(),
  trigger: z.enum(AutoDispatchTriggerValues),
  parcel: z
    .object({
      draft: z.object({
        template: z.string(),
        lengthCm: z.string(),
        widthCm: z.string(),
        heightCm: z.string(),
        weightKg: z.string(),
      }),
      customTemplate: z.boolean(),
    })
    .superRefine(({ draft, customTemplate }, context) => {
      const problem = validateDraft(draft, { customTemplate });
      if (problem !== null) {
        context.addIssue({ code: 'custom', message: problem });
      }
    }),
});

export type AutomaticLabelsFormValues = z.input<typeof automaticLabelsSchema>;
export type AutomaticLabelsSubmission = z.output<typeof automaticLabelsSchema>;
