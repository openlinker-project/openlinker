/**
 * Fakturownia connection-config contribution
 *
 * The connection page's fields for `config`, and how they are written back. A
 * cleared field is saved as `null`, never deleted: the form merges into a fresh
 * read of the connection on save, which would bring a deleted key back.
 *
 * @module plugins/fakturownia
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readConfigString, readOptionalConfigString } from '../../shared/plugins';
import {
  FAKTUROWNIA_EXEMPTION_KINDS,
  FAKTUROWNIA_NP_TAX_KINDS,
  FAKTUROWNIA_PAYMENT_METHODS,
  parseSubdomain,
} from './fakturownia-config';
import { getFakturowniaMessages } from './messages';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.subdomain` */
    fakturowniaSubdomain?: string;
    /** `config.defaultPaymentMethod` */
    fakturowniaPaymentMethod?: string;
    /** `config.bankAccount`, the whole snapshot as JSON; empty = none picked. */
    fakturowniaBankAccount?: string;
    /** `config.annotationsDefault.exemptionBasis.kind` */
    fakturowniaExemptionKind?: string;
    /** `config.annotationsDefault.exemptionBasis.text` */
    fakturowniaExemptionText?: string;
    /** `config.npTaxKind` */
    fakturowniaNpTaxKind?: string;
  }
}

type ErrorKey = keyof ReturnType<typeof getFakturowniaMessages>['errors'];
const error = (key: ErrorKey): string => getFakturowniaMessages().errors[key];

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

const optionalOneOf = (values: readonly [string, ...string[]]): z.ZodTypeAny =>
  z.union([z.enum(values), z.literal('')]).optional();

const schemaShape: ConnectionConfigContribution['schemaShape'] = {
  fakturowniaSubdomain: z
    .string()
    .refine((value) => parseSubdomain(value) !== null, { error: () => error('subdomain') })
    .optional(),
  fakturowniaPaymentMethod: optionalOneOf(FAKTUROWNIA_PAYMENT_METHODS),
  fakturowniaBankAccount: z.string().optional(),
  fakturowniaExemptionKind: optionalOneOf(FAKTUROWNIA_EXEMPTION_KINDS),
  fakturowniaExemptionText: z
    .string()
    .max(256, { error: () => error('exemptionTextTooLong') })
    .optional(),
  fakturowniaNpTaxKind: optionalOneOf(FAKTUROWNIA_NP_TAX_KINDS),
};

/** A legal basis is what it cites AND the text, or neither. */
function superRefine(values: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const kind = readConfigString(values, 'fakturowniaExemptionKind');
  const text = readConfigString(values, 'fakturowniaExemptionText').trim();
  if (Boolean(kind) === Boolean(text)) return;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: [kind ? 'fakturowniaExemptionText' : 'fakturowniaExemptionKind'],
    message: error(kind ? 'exemptionTextRequired' : 'exemptionKindRequired'),
  });
}

function applyToConfig(
  config: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };

  const subdomain = readOptionalConfigString(patch, 'fakturowniaSubdomain');
  // What cannot be parsed yet is kept as typed, so the field shows its error.
  if (subdomain !== undefined) next.subdomain = parseSubdomain(subdomain) ?? subdomain;

  const paymentMethod = readOptionalConfigString(patch, 'fakturowniaPaymentMethod');
  if (paymentMethod !== undefined) next.defaultPaymentMethod = paymentMethod || null;

  const npTaxKind = readOptionalConfigString(patch, 'fakturowniaNpTaxKind');
  if (npTaxKind !== undefined) next.npTaxKind = npTaxKind || null;

  const bankAccount = readOptionalConfigString(patch, 'fakturowniaBankAccount');
  if (bankAccount !== undefined) {
    next.bankAccount = bankAccount ? (JSON.parse(bankAccount) as unknown) : null;
  }

  const kind = readOptionalConfigString(patch, 'fakturowniaExemptionKind');
  const text = readOptionalConfigString(patch, 'fakturowniaExemptionText');
  if (kind !== undefined || text !== undefined) {
    const annotations = asObject(next.annotationsDefault);
    const basis = asObject(annotations.exemptionBasis);
    const merged = {
      kind: kind ?? readConfigString(basis, 'kind'),
      text: text ?? readConfigString(basis, 'text'),
    };
    next.annotationsDefault = {
      ...annotations,
      exemptionBasis: merged.kind || merged.text ? merged : null,
    };
  }
  return next;
}

export const fakturowniaConnectionConfig: ConnectionConfigContribution = {
  schemaShape,
  superRefine,
  readConfigToForm: (config) => {
    const basis = asObject(asObject(config.annotationsDefault).exemptionBasis);
    return {
      fakturowniaSubdomain: readConfigString(config, 'subdomain'),
      fakturowniaPaymentMethod: readConfigString(config, 'defaultPaymentMethod'),
      fakturowniaBankAccount: config.bankAccount ? JSON.stringify(config.bankAccount) : '',
      fakturowniaExemptionKind: readConfigString(basis, 'kind'),
      fakturowniaExemptionText: readConfigString(basis, 'text'),
      fakturowniaNpTaxKind: readConfigString(config, 'npTaxKind'),
    };
  },
  applyToConfig,
};
