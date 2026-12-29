/**
 * DHL Parcel Polska setup schema
 *
 * Zod schema and form-to-API mapping for the guided DHL connection wizard,
 * plus the field rules and the sender-address key table the edit form
 * (`dhl-connection-config.ts`) shares, so create and edit validate alike.
 *
 * The rules mirror the backend config validator for fast feedback; the server
 * stays the authoritative gate. `enabledCapabilities` is omitted from the
 * payload on purpose: `ShippingProviderManager` is not in the backend's
 * `CoreCapabilityValues`, so the API defaults the connection to the adapter's
 * supported set instead (the DPD wizard's reasoning).
 *
 * @module plugins/dhl
 */
import { z } from 'zod';
import type { CreateConnectionInput } from '../../features/connections';
import { getDhlMessages } from './messages';

export const DHL_PLATFORM_TYPE = 'dhl';
export const DHL_ADAPTER_KEY = 'dhl.parcel.webapi2.v1';

export const DHL_ENVIRONMENT_VALUES = ['sandbox', 'production'] as const;
export type DhlEnvironment = (typeof DHL_ENVIRONMENT_VALUES)[number];

/** BLP, LBLP and LP are PDF; ZBLP and ZBLP300 are Zebra ZPL. */
export const DHL_LABEL_TYPE_VALUES = ['BLP', 'LBLP', 'ZBLP', 'ZBLP300', 'LP'] as const;
export type DhlLabelType = (typeof DHL_LABEL_TYPE_VALUES)[number];
/** What the adapter uses when `config.labelType` is absent. */
export const DHL_DEFAULT_LABEL_TYPE: DhlLabelType = 'BLP';

export const DHL_ACCOUNT_NUMBER_PATTERN = /^\d{7}$/;
export const DHL_POSTAL_CODE_PATTERN = /^\d{2}-?\d{3}$/;

type DhlSchemaKey = keyof ReturnType<typeof getDhlMessages>['dhlSetupSchema'];

/** Read at validation time, so the message follows the active language. */
export function dhlSchemaMessage(key: DhlSchemaKey): { error: () => string } {
  return { error: () => getDhlMessages().dhlSetupSchema[key] };
}

/**
 * `config.senderAddress` keys, in form order, with whether the backend
 * requires them. One table so the wizard, the edit form and the payload
 * cannot disagree on a key name.
 */
export const DHL_SENDER_FIELDS = [
  { suffix: 'Company', key: 'company', required: false },
  { suffix: 'Name', key: 'name', required: false },
  { suffix: 'Street', key: 'street', required: true },
  { suffix: 'HouseNumber', key: 'houseNumber', required: true },
  { suffix: 'ApartmentNumber', key: 'apartmentNumber', required: false },
  { suffix: 'City', key: 'city', required: true },
  { suffix: 'PostalCode', key: 'postalCode', required: true },
  { suffix: 'Phone', key: 'phone', required: true },
  { suffix: 'Email', key: 'email', required: false },
] as const;

export type DhlSenderSuffix = (typeof DHL_SENDER_FIELDS)[number]['suffix'];

const optionalText = z.string().trim().max(100).optional();

export const dhlSenderRules = {
  Company: optionalText,
  Name: optionalText,
  Street: z.string().trim().min(1, dhlSchemaMessage('streetRequired')).max(100),
  HouseNumber: z.string().trim().min(1, dhlSchemaMessage('houseNumberRequired')).max(20),
  ApartmentNumber: z.string().trim().max(20).optional(),
  City: z.string().trim().min(1, dhlSchemaMessage('cityRequired')).max(50),
  PostalCode: z.string().trim().regex(DHL_POSTAL_CODE_PATTERN, dhlSchemaMessage('postalCodeFormat')),
  Phone: z.string().trim().min(1, dhlSchemaMessage('phoneRequired')).max(20),
  Email: z
    .union([z.string().trim().email(dhlSchemaMessage('emailInvalid')), z.literal('')])
    .optional(),
} satisfies Record<DhlSenderSuffix, z.ZodType>;

export const dhlAccountNumberRule = z
  .string()
  .trim()
  .regex(DHL_ACCOUNT_NUMBER_PATTERN, dhlSchemaMessage('accountNumberFormat'));

export const dhlSetupSchema = z.object({
  name: z.string().trim().min(1, dhlSchemaMessage('nameRequired')),
  // Case-sensitive key name, so only surrounding whitespace is trimmed.
  username: z.string().trim().min(1, dhlSchemaMessage('usernameRequired')),
  password: z.string().min(1, dhlSchemaMessage('passwordRequired')),
  environment: z.enum(DHL_ENVIRONMENT_VALUES),
  accountNumber: dhlAccountNumberRule,
  labelType: z.enum(DHL_LABEL_TYPE_VALUES),
  senderCompany: dhlSenderRules.Company,
  senderName: dhlSenderRules.Name,
  senderStreet: dhlSenderRules.Street,
  senderHouseNumber: dhlSenderRules.HouseNumber,
  senderApartmentNumber: dhlSenderRules.ApartmentNumber,
  senderCity: dhlSenderRules.City,
  senderPostalCode: dhlSenderRules.PostalCode,
  senderPhone: dhlSenderRules.Phone,
  senderEmail: dhlSenderRules.Email,
});

export type DhlSetupFormValues = z.input<typeof dhlSetupSchema>;
export type DhlSetupFormSubmission = z.output<typeof dhlSetupSchema>;

export const DHL_SETUP_DEFAULT_VALUES: DhlSetupFormValues = {
  name: '',
  username: '',
  password: '',
  environment: 'sandbox',
  accountNumber: '',
  labelType: DHL_DEFAULT_LABEL_TYPE,
  senderCompany: '',
  senderName: '',
  senderStreet: '',
  senderHouseNumber: '',
  senderApartmentNumber: '',
  senderCity: '',
  senderPostalCode: '',
  senderPhone: '',
  senderEmail: '',
};

export function toCreateConnectionInput(values: DhlSetupFormSubmission): CreateConnectionInput {
  const senderAddress: Record<string, string> = {};
  for (const { suffix, key } of DHL_SENDER_FIELDS) {
    const value = values[`sender${suffix}`];
    if (value) senderAddress[key] = value;
  }
  return {
    name: values.name,
    platformType: DHL_PLATFORM_TYPE,
    adapterKey: DHL_ADAPTER_KEY,
    credentials: { username: values.username, password: values.password },
    config: {
      environment: values.environment,
      accountNumber: values.accountNumber,
      senderAddress,
      labelType: values.labelType,
    },
  };
}
