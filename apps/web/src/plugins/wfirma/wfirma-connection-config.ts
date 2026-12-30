/**
 * wFirma connection-config contribution
 *
 * The connection page's fields for `config`, and how they are written back. A
 * cleared field is saved as `null`, never deleted: the form merges into a fresh
 * read of the connection on save, which would bring a deleted key back.
 *
 * @module plugins/wfirma
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readConfigString, readOptionalConfigString } from '../../shared/plugins';
import { getWfirmaMessages } from './messages';
import { WFIRMA_PAYMENT_METHODS, isCompanyId } from './wfirma-config';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.companyId` */
    wfirmaCompanyId?: string;
    /** `config.defaultPaymentMethod` */
    wfirmaPaymentMethod?: string;
    /** `config.bankAccount`, the whole snapshot as JSON; empty = none picked. */
    wfirmaBankAccount?: string;
  }
}

const schemaShape: ConnectionConfigContribution['schemaShape'] = {
  wfirmaCompanyId: z
    .string()
    .refine(isCompanyId, { error: () => getWfirmaMessages().errors.companyId })
    .optional(),
  wfirmaPaymentMethod: z.union([z.enum(WFIRMA_PAYMENT_METHODS), z.literal('')]).optional(),
  wfirmaBankAccount: z.string().optional(),
};

function applyToConfig(
  config: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };

  const companyId = readOptionalConfigString(patch, 'wfirmaCompanyId');
  if (companyId !== undefined) next.companyId = companyId.trim();

  const paymentMethod = readOptionalConfigString(patch, 'wfirmaPaymentMethod');
  if (paymentMethod !== undefined) next.defaultPaymentMethod = paymentMethod || null;

  const bankAccount = readOptionalConfigString(patch, 'wfirmaBankAccount');
  if (bankAccount !== undefined) {
    next.bankAccount = bankAccount ? (JSON.parse(bankAccount) as unknown) : null;
  }
  return next;
}

export const wfirmaConnectionConfig: ConnectionConfigContribution = {
  schemaShape,
  readConfigToForm: (config) => ({
    wfirmaCompanyId: readConfigString(config, 'companyId'),
    wfirmaPaymentMethod: readConfigString(config, 'defaultPaymentMethod'),
    wfirmaBankAccount: config.bankAccount ? JSON.stringify(config.bankAccount) : '',
  }),
  applyToConfig,
};
