/**
 * Furgonetka setup form schema (#4501)
 *
 * The three values the OAuth start needs: the environment (which Furgonetka
 * host the code is exchanged at), an optional connection name and an optional
 * company id for an account that manages several companies. Credentials are
 * never typed here; the operator signs in on the Furgonetka site.
 *
 * @module plugins/furgonetka/components
 */
import { z } from 'zod';
import {
  FURGONETKA_ENVIRONMENT_VALUES,
  type StartFurgonetkaOAuthInput,
} from '../../../features/furgonetka';
import { getFurgonetkaMessages } from '../messages';

const POSITIVE_WHOLE_NUMBER = /^[1-9]\d*$/;

export const furgonetkaSetupSchema = z.object({
  environment: z.enum(FURGONETKA_ENVIRONMENT_VALUES),
  connectionName: z.string().trim().max(120),
  companyId: z
    .string()
    .trim()
    // Read when a value is validated, so the message follows the active language.
    .refine((value) => value === '' || POSITIVE_WHOLE_NUMBER.test(value), {
      error: () => getFurgonetkaMessages().setup.companyId.invalid,
    }),
});

export type FurgonetkaSetupFormValues = z.input<typeof furgonetkaSetupSchema>;

export const FURGONETKA_SETUP_DEFAULT_VALUES: FurgonetkaSetupFormValues = {
  environment: 'sandbox',
  connectionName: '',
  companyId: '',
};

/** The OAuth start body; a re-authorization names the connection it rotates. */
export function toStartFurgonetkaOAuthInput(
  values: FurgonetkaSetupFormValues,
  reauthConnectionId: string | undefined,
): StartFurgonetkaOAuthInput {
  const name = values.connectionName.trim();
  const companyId = values.companyId.trim();
  return {
    environment: values.environment,
    ...(name !== '' ? { connectionName: name } : {}),
    ...(companyId !== '' ? { companyId: Number.parseInt(companyId, 10) } : {}),
    ...(reauthConnectionId ? { connectionId: reauthConnectionId } : {}),
  };
}
