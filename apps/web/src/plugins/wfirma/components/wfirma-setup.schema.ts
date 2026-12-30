/**
 * wFirma Setup Schema
 *
 * Validation of the setup form and its mapping to the create request.
 * `enabledCapabilities` is left out, so the server enables what the adapter
 * supports.
 *
 * @module plugins/wfirma/components
 */
import { z } from 'zod';
import type { CreateConnectionInput } from '../../../features/connections';
import {
  WFIRMA_ADAPTER_KEY,
  WFIRMA_PAYMENT_METHODS,
  isCompanyId,
} from '../wfirma-config';
import type { getWfirmaMessages } from '../messages';

type ErrorCopy = ReturnType<typeof getWfirmaMessages>['errors'];

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred Zod type IS the contract
export function createWfirmaSetupSchema(errors: ErrorCopy) {
  return z.object({
    name: z.string().trim().min(1, errors.nameRequired),
    accessKey: z.string().trim().min(1, errors.accessKeyRequired),
    secretKey: z.string().trim().min(1, errors.secretKeyRequired),
    appKey: z.string().trim().min(1, errors.appKeyRequired),
    companyId: z.string().trim().refine(isCompanyId, errors.companyId),
    defaultPaymentMethod: z.enum(WFIRMA_PAYMENT_METHODS),
  });
}

type SetupSchema = ReturnType<typeof createWfirmaSetupSchema>;
export type WfirmaSetupValues = z.input<SetupSchema>;
export type WfirmaSetupSubmission = z.output<SetupSchema>;

export const WFIRMA_SETUP_DEFAULTS: WfirmaSetupValues = {
  name: '',
  accessKey: '',
  secretKey: '',
  appKey: '',
  companyId: '',
  defaultPaymentMethod: 'transfer',
};

export function toCreateConnectionInput(values: WfirmaSetupSubmission): CreateConnectionInput {
  return {
    name: values.name,
    platformType: 'wfirma',
    adapterKey: WFIRMA_ADAPTER_KEY,
    credentials: {
      accessKey: values.accessKey,
      secretKey: values.secretKey,
      appKey: values.appKey,
    },
    config: { companyId: values.companyId, defaultPaymentMethod: values.defaultPaymentMethod },
  };
}
