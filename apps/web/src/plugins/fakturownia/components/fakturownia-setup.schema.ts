/**
 * Fakturownia Setup Schema
 *
 * Validation of the setup form and its mapping to the create request.
 * `enabledCapabilities` is left out, so the server enables what the adapter
 * supports.
 *
 * @module plugins/fakturownia/components
 */
import { z } from 'zod';
import type { CreateConnectionInput } from '../../../features/connections';
import {
  FAKTUROWNIA_ADAPTER_KEY,
  FAKTUROWNIA_PAYMENT_METHODS,
  parseSubdomain,
} from '../fakturownia-config';
import type { getFakturowniaMessages } from '../messages';

type ErrorCopy = ReturnType<typeof getFakturowniaMessages>['errors'];

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred Zod type IS the contract
export function createFakturowniaSetupSchema(errors: ErrorCopy) {
  return z.object({
    name: z.string().trim().min(1, errors.nameRequired),
    subdomain: z.string().transform((value, ctx) => {
      const subdomain = parseSubdomain(value);
      if (subdomain !== null) return subdomain;
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: errors.subdomain });
      return z.NEVER;
    }),
    apiToken: z.string().trim().min(1, errors.apiTokenRequired),
    defaultPaymentMethod: z.enum(FAKTUROWNIA_PAYMENT_METHODS),
  });
}

type SetupSchema = ReturnType<typeof createFakturowniaSetupSchema>;
export type FakturowniaSetupValues = z.input<SetupSchema>;
export type FakturowniaSetupSubmission = z.output<SetupSchema>;

export const FAKTUROWNIA_SETUP_DEFAULTS: FakturowniaSetupValues = {
  name: '',
  subdomain: '',
  apiToken: '',
  defaultPaymentMethod: 'transfer',
};

export function toCreateConnectionInput(values: FakturowniaSetupSubmission): CreateConnectionInput {
  return {
    name: values.name,
    platformType: 'fakturownia',
    adapterKey: FAKTUROWNIA_ADAPTER_KEY,
    credentials: { apiToken: values.apiToken },
    config: { subdomain: values.subdomain, defaultPaymentMethod: values.defaultPaymentMethod },
  };
}
