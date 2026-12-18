/**
 * DHL Parcel Connection-Config Contribution
 *
 * The non-render half of the DHL settings on the edit page: environment,
 * customer number, default label format and the sender address. Each field
 * syncs one keystroke at a time through the host's `syncStructuredToJson`, so
 * `applyToConfig` touches only the keys on the patch and keeps siblings and
 * the operator's own raw-JSON keys.
 *
 * The sender address is written as a whole object, so clearing an optional
 * leaf drops it from the object - which the host's shallow
 * `{ ...fresh.config, ...input.config }` save merge cannot undo, because the
 * whole `senderAddress` value is replaced.
 *
 * @module plugins/dhl
 */
import { z } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readConfigString, readOptionalConfigString } from '../../shared/plugins';
import {
  DHL_DEFAULT_LABEL_TYPE,
  DHL_ENVIRONMENT_VALUES,
  DHL_LABEL_TYPE_VALUES,
  DHL_SENDER_FIELDS,
  dhlAccountNumberRule,
  dhlSenderRules,
} from './dhl-setup.schema';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.environment`. */
    dhlEnvironment?: string;
    /** `config.accountNumber` - the 7-digit customer number (SAP). */
    dhlAccountNumber?: string;
    /** `config.labelType`; absent reads as the adapter default. */
    dhlLabelType?: string;
    dhlSenderCompany?: string;
    dhlSenderName?: string;
    dhlSenderStreet?: string;
    dhlSenderHouseNumber?: string;
    dhlSenderApartmentNumber?: string;
    dhlSenderCity?: string;
    dhlSenderPostalCode?: string;
    dhlSenderPhone?: string;
    dhlSenderEmail?: string;
  }
}

/** Form field name for a sender leaf, e.g. `dhlSenderCity`. */
export function dhlSenderFormField(
  suffix: (typeof DHL_SENDER_FIELDS)[number]['suffix'],
): `dhlSender${typeof suffix}` {
  return `dhlSender${suffix}`;
}

// Annotated so TS keeps the excess-property check live (the KSeF precedent).
const dhlSchemaShape: ConnectionConfigContribution['schemaShape'] = {
  // '' is the honest read of a config with no environment; the backend
  // refuses that save, so the form does not invent one.
  dhlEnvironment: z.union([z.enum(DHL_ENVIRONMENT_VALUES), z.literal('')]).optional(),
  dhlAccountNumber: dhlAccountNumberRule.optional(),
  dhlLabelType: z.enum(DHL_LABEL_TYPE_VALUES).optional(),
  dhlSenderCompany: dhlSenderRules.Company,
  dhlSenderName: dhlSenderRules.Name,
  dhlSenderStreet: dhlSenderRules.Street.optional(),
  dhlSenderHouseNumber: dhlSenderRules.HouseNumber.optional(),
  dhlSenderApartmentNumber: dhlSenderRules.ApartmentNumber,
  dhlSenderCity: dhlSenderRules.City.optional(),
  dhlSenderPostalCode: dhlSenderRules.PostalCode.optional(),
  dhlSenderPhone: dhlSenderRules.Phone.optional(),
  dhlSenderEmail: dhlSenderRules.Email,
};

function readSenderBag(config: Record<string, unknown>): Record<string, unknown> {
  const raw = config.senderAddress;
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function applyDhlConfig(
  config: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };

  const environment = readOptionalConfigString(patch, 'dhlEnvironment');
  if (environment !== undefined && (DHL_ENVIRONMENT_VALUES as readonly string[]).includes(environment)) {
    next.environment = environment;
  }
  const accountNumber = readOptionalConfigString(patch, 'dhlAccountNumber');
  if (accountNumber !== undefined) {
    next.accountNumber = accountNumber.trim();
  }
  const labelType = readOptionalConfigString(patch, 'dhlLabelType');
  if (labelType !== undefined && (DHL_LABEL_TYPE_VALUES as readonly string[]).includes(labelType)) {
    next.labelType = labelType;
  }

  const touched = DHL_SENDER_FIELDS.filter(
    ({ suffix }) => readOptionalConfigString(patch, dhlSenderFormField(suffix)) !== undefined,
  );
  if (touched.length > 0) {
    const sender: Record<string, unknown> = { ...readSenderBag(config) };
    for (const { suffix, key } of touched) {
      const value = (readOptionalConfigString(patch, dhlSenderFormField(suffix)) ?? '').trim();
      if (value.length > 0) {
        sender[key] = value;
      } else {
        delete sender[key];
      }
    }
    next.senderAddress = sender;
  }
  return next;
}

export const dhlConnectionConfig: ConnectionConfigContribution = {
  schemaShape: dhlSchemaShape,
  readConfigToForm: (config) => {
    const sender = readSenderBag(config);
    const environment = readConfigString(config, 'environment');
    const labelType = readConfigString(config, 'labelType');
    return {
      dhlEnvironment: environment,
      dhlAccountNumber: readConfigString(config, 'accountNumber'),
      dhlLabelType: (DHL_LABEL_TYPE_VALUES as readonly string[]).includes(labelType)
        ? labelType
        : DHL_DEFAULT_LABEL_TYPE,
      ...Object.fromEntries(
        DHL_SENDER_FIELDS.map(({ suffix, key }) => [
          dhlSenderFormField(suffix),
          readConfigString(sender, key),
        ]),
      ),
    };
  },
  applyToConfig: applyDhlConfig,
};
