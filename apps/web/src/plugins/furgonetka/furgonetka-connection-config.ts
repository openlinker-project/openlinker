/**
 * Furgonetka Connection-Config Contribution (#4501)
 *
 * The non-render half of the Furgonetka edit section: `companyId`,
 * `senderAddress`, `codIban` and `defaultServices` (`kurier` / `pickup`), the
 * keys `parseFurgonetkaConfig` reads on the API. `environment` is not editable
 * here: it decides which host the stored token belongs to, so changing it means
 * a new connection, not an edit.
 *
 * Every rule is no stricter than the API's parser, which refuses the same
 * values on save. The sender address is all-or-nothing there (six required
 * parts once any is given), so the form says which part is missing instead of
 * letting the save fail on a summary.
 *
 * CLEARING WRITES `null`, NOT A DELETED KEY: the host submit merges
 * `{ ...fresh.config, ...input.config }` shallowly, so a deleted top-level key
 * would come back from the refetch. The API reads `null` like absent.
 *
 * @module plugins/furgonetka
 */
import { z, type RefinementCtx } from 'zod';
import type { ConnectionConfigContribution } from '../../shared/plugins';
import { readConfigString, readOptionalConfigString } from '../../shared/plugins';
import { getFurgonetkaMessages } from './messages';

declare module '../../shared/plugins/plugin.types' {
  interface PluginEditConnectionFields {
    /** `config.companyId`, entered as a string. */
    furgonetkaCompanyId?: string;
    furgonetkaSenderName?: string;
    furgonetkaSenderCompany?: string;
    furgonetkaSenderStreet?: string;
    furgonetkaSenderPostcode?: string;
    furgonetkaSenderCity?: string;
    /** `config.senderAddress.countryCode`, upper-cased on save. */
    furgonetkaSenderCountryCode?: string;
    furgonetkaSenderEmail?: string;
    furgonetkaSenderPhone?: string;
    /** `config.codIban`. */
    furgonetkaCodIban?: string;
    /** `config.defaultServices.kurier`, a service id from the catalog. */
    furgonetkaDefaultCourierService?: string;
    /** `config.defaultServices.pickup`, a service id from the catalog. */
    furgonetkaDefaultPickupService?: string;
  }
}

export const SENDER_ADDRESS_PARTS = [
  'name',
  'company',
  'street',
  'postcode',
  'city',
  'countryCode',
  'email',
  'phone',
] as const;

export type SenderAddressPart = (typeof SENDER_ADDRESS_PARTS)[number];

/** Mirrors `REQUIRED_SENDER_FIELDS` in `furgonetka-config.policy.ts`. */
const REQUIRED_SENDER_PARTS: readonly SenderAddressPart[] = [
  'street',
  'postcode',
  'city',
  'countryCode',
  'email',
  'phone',
];

/** The form field each `senderAddress` part is edited through. */
export const SENDER_ADDRESS_FORM_FIELDS = {
  name: 'furgonetkaSenderName',
  company: 'furgonetkaSenderCompany',
  street: 'furgonetkaSenderStreet',
  postcode: 'furgonetkaSenderPostcode',
  city: 'furgonetkaSenderCity',
  countryCode: 'furgonetkaSenderCountryCode',
  email: 'furgonetkaSenderEmail',
  phone: 'furgonetkaSenderPhone',
} as const satisfies Record<SenderAddressPart, string>;

const POSITIVE_WHOLE_NUMBER = /^[1-9]\d*$/;
const COUNTRY_CODE = /^[A-Za-z]{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

type ConfigMessageKey = keyof ReturnType<typeof getFurgonetkaMessages>['connectionConfig'];

/** Read when a value is validated, so the message follows the active language. */
function msg(key: ConfigMessageKey): { error: () => string } {
  return { error: () => getFurgonetkaMessages().connectionConfig[key] };
}

function optionalMatching(pattern: RegExp, key: ConfigMessageKey): z.ZodTypeAny {
  return z
    .string()
    .trim()
    .refine((value) => value === '' || pattern.test(value), msg(key))
    .optional();
}

const text = z.string().trim().optional();

// Annotated so TS keeps the excess-property check live (the KSeF precedent).
const furgonetkaSchemaShape: ConnectionConfigContribution['schemaShape'] = {
  furgonetkaCompanyId: optionalMatching(POSITIVE_WHOLE_NUMBER, 'companyIdInvalid'),
  furgonetkaSenderName: text,
  furgonetkaSenderCompany: text,
  furgonetkaSenderStreet: text,
  furgonetkaSenderPostcode: text,
  furgonetkaSenderCity: text,
  furgonetkaSenderCountryCode: optionalMatching(COUNTRY_CODE, 'countryCode'),
  furgonetkaSenderEmail: optionalMatching(EMAIL, 'emailInvalid'),
  furgonetkaSenderPhone: text,
  furgonetkaCodIban: text,
  furgonetkaDefaultCourierService: text,
  furgonetkaDefaultPickupService: text,
};

function readRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readTrimmed(values: Record<string, unknown>, key: string): string {
  const value = values[key];
  return typeof value === 'string' ? value.trim() : '';
}

function refineSenderAddress(values: Record<string, unknown>, ctx: RefinementCtx): void {
  const given = SENDER_ADDRESS_PARTS.some(
    (part) => readTrimmed(values, SENDER_ADDRESS_FORM_FIELDS[part]) !== '',
  );
  if (!given) return;
  for (const part of REQUIRED_SENDER_PARTS) {
    if (readTrimmed(values, SENDER_ADDRESS_FORM_FIELDS[part]) === '') {
      ctx.addIssue({
        code: 'custom',
        path: [SENDER_ADDRESS_FORM_FIELDS[part]],
        message: getFurgonetkaMessages().connectionConfig.senderPartRequired,
      });
    }
  }
}

function readFurgonetkaConfig(config: Record<string, unknown>): Record<string, string> {
  const companyId = config.companyId;
  const sender = readRecord(config.senderAddress);
  const services = readRecord(config.defaultServices);
  const form: Record<string, string> = {
    furgonetkaCompanyId:
      typeof companyId === 'number' && Number.isInteger(companyId) && companyId > 0
        ? String(companyId)
        : '',
    furgonetkaCodIban: readConfigString(config, 'codIban'),
    furgonetkaDefaultCourierService: readConfigString(services, 'kurier'),
    furgonetkaDefaultPickupService: readConfigString(services, 'pickup'),
  };
  for (const part of SENDER_ADDRESS_PARTS) {
    form[SENDER_ADDRESS_FORM_FIELDS[part]] = readConfigString(sender, part);
  }
  return form;
}

function applySenderAddress(next: Record<string, unknown>, patch: Record<string, unknown>): void {
  const changed = SENDER_ADDRESS_PARTS.filter(
    (part) => readOptionalConfigString(patch, SENDER_ADDRESS_FORM_FIELDS[part]) !== undefined,
  );
  if (changed.length === 0) return;
  const address: Record<string, unknown> = { ...readRecord(next.senderAddress) };
  for (const part of changed) {
    const raw = (readOptionalConfigString(patch, SENDER_ADDRESS_FORM_FIELDS[part]) ?? '').trim();
    const value = part === 'countryCode' ? raw.toUpperCase() : raw;
    if (value === '') delete address[part];
    else address[part] = value;
  }
  next.senderAddress = Object.keys(address).length === 0 ? null : address;
}

function applyDefaultServices(next: Record<string, unknown>, patch: Record<string, unknown>): void {
  const courier = readOptionalConfigString(patch, 'furgonetkaDefaultCourierService');
  const pickup = readOptionalConfigString(patch, 'furgonetkaDefaultPickupService');
  if (courier === undefined && pickup === undefined) return;
  const services: Record<string, unknown> = { ...readRecord(next.defaultServices) };
  if (courier !== undefined) services.kurier = courier.trim() === '' ? null : courier.trim();
  if (pickup !== undefined) services.pickup = pickup.trim() === '' ? null : pickup.trim();
  const anySet = Object.values(services).some((value) => value !== null && value !== undefined);
  next.defaultServices = anySet ? services : null;
}

function applyFurgonetkaConfig(
  config: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };

  const companyId = readOptionalConfigString(patch, 'furgonetkaCompanyId');
  if (companyId !== undefined) {
    const value = companyId.trim();
    next.companyId = POSITIVE_WHOLE_NUMBER.test(value) ? Number.parseInt(value, 10) : null;
  }

  const codIban = readOptionalConfigString(patch, 'furgonetkaCodIban');
  if (codIban !== undefined) {
    next.codIban = codIban.trim() === '' ? null : codIban.trim();
  }

  applySenderAddress(next, patch);
  applyDefaultServices(next, patch);
  return next;
}

export const furgonetkaConnectionConfig: ConnectionConfigContribution = {
  schemaShape: furgonetkaSchemaShape,
  superRefine: refineSenderAddress,
  readConfigToForm: readFurgonetkaConfig,
  applyToConfig: applyFurgonetkaConfig,
};
