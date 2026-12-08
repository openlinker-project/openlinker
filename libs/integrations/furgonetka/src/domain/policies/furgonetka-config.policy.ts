/**
 * Furgonetka Config Policy
 *
 * Parses `Connection.config` into `FurgonetkaConnectionConfig`, naming every
 * field it refuses. Shared by the config shape validator (a save) and the
 * client builder (a call), so the two cannot disagree. Unknown keys are left
 * alone: the host stores its own keys (`rateLimit`, `oauthAccountId`, ...) in
 * the same object. Optional keys accept `null`, which is how the edit form
 * clears a value.
 *
 * @module libs/integrations/furgonetka/src/domain/policies
 */
import {
  FurgonetkaEnvironmentValues,
  type FurgonetkaConnectionConfig,
  type FurgonetkaDefaultServices,
  type FurgonetkaEnvironment,
  type FurgonetkaSenderAddress,
} from '../types/furgonetka-config.types';

export interface FurgonetkaConfigIssue {
  readonly path: string;
  readonly message: string;
}

export type FurgonetkaConfigParseResult =
  | { readonly ok: true; readonly config: FurgonetkaConnectionConfig }
  | { readonly ok: false; readonly issues: readonly FurgonetkaConfigIssue[] };

const REQUIRED_SENDER_FIELDS = ['street', 'postcode', 'city', 'countryCode', 'email', 'phone'] as const;
const OPTIONAL_SENDER_FIELDS = ['name', 'company'] as const;
const COUNTRY_CODE = /^[A-Z]{2}$/;

type Raw = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseFurgonetkaConfig(raw: unknown): FurgonetkaConfigParseResult {
  const issues: FurgonetkaConfigIssue[] = [];
  const source: Raw = isRecord(raw) ? raw : {};

  const environment = source.environment;
  if (!FurgonetkaEnvironmentValues.includes(environment as FurgonetkaEnvironment)) {
    issues.push({ path: 'environment', message: `must be one of: ${FurgonetkaEnvironmentValues.join(', ')}` });
  }

  const companyId = source.companyId;
  if (companyId !== undefined && companyId !== null && !(Number.isInteger(companyId) && (companyId as number) > 0)) {
    issues.push({ path: 'companyId', message: 'must be a positive integer company id from Furgonetka' });
  }

  const senderAddress = parseSenderAddress(source.senderAddress, issues);

  const codIban = source.codIban;
  if (codIban !== undefined && codIban !== null && !isNonEmptyString(codIban)) {
    issues.push({ path: 'codIban', message: 'must be a non-empty bank account number' });
  }

  const defaultServices = parseDefaultServices(source.defaultServices, issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    config: {
      environment: environment as FurgonetkaEnvironment,
      companyId: (companyId as number | null | undefined) ?? null,
      senderAddress,
      codIban: isNonEmptyString(codIban) ? codIban.trim() : null,
      defaultServices,
    },
  };
}

function parseSenderAddress(value: unknown, issues: FurgonetkaConfigIssue[]): FurgonetkaSenderAddress | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isRecord(value)) {
    issues.push({ path: 'senderAddress', message: 'must be an object' });
    return null;
  }
  const before = issues.length;
  for (const field of REQUIRED_SENDER_FIELDS) {
    if (!isNonEmptyString(value[field])) {
      issues.push({ path: `senderAddress.${field}`, message: 'is required' });
    }
  }
  for (const field of OPTIONAL_SENDER_FIELDS) {
    const optional = value[field];
    if (optional !== undefined && optional !== null && typeof optional !== 'string') {
      issues.push({ path: `senderAddress.${field}`, message: 'must be text' });
    }
  }
  if (isNonEmptyString(value.countryCode) && !COUNTRY_CODE.test(value.countryCode.trim())) {
    issues.push({ path: 'senderAddress.countryCode', message: 'must be a two-letter upper-case country code' });
  }
  if (issues.length > before) {
    return null;
  }
  const text = (field: string): string => String(value[field]).trim();
  const optionalText = (field: string): string | undefined =>
    isNonEmptyString(value[field]) ? text(field) : undefined;
  return {
    name: optionalText('name'),
    company: optionalText('company'),
    street: text('street'),
    postcode: text('postcode'),
    city: text('city'),
    countryCode: text('countryCode'),
    email: text('email'),
    phone: text('phone'),
  };
}

function parseDefaultServices(value: unknown, issues: FurgonetkaConfigIssue[]): FurgonetkaDefaultServices | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isRecord(value)) {
    issues.push({ path: 'defaultServices', message: 'must be an object' });
    return null;
  }
  const read = (field: 'kurier' | 'pickup'): string | null => {
    const service = value[field];
    if (service === undefined || service === null) {
      return null;
    }
    if (!isNonEmptyString(service)) {
      issues.push({ path: `defaultServices.${field}`, message: 'must be a Furgonetka service code' });
      return null;
    }
    return service.trim();
  };
  return { kurier: read('kurier'), pickup: read('pickup') };
}
