/**
 * InPost Von Halsky Config Policy
 *
 * Parses `Connection.config`, naming every field it refuses. The config shape
 * validator (a save) and the client builder (a call) share it, so the two
 * cannot disagree. Unknown keys are left alone, because the host stores its
 * own keys in the same object.
 *
 * `fixedStoreIssues` refuses, on an update, a change of the fields that name
 * the store: the environment and the organization ID. The offer and order
 * links, the cursors and the stock writes of a connection belong to one store,
 * so another store is a new connection.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import {
  VonHalskyEnvironmentValues,
  type VonHalskyConnectionConfig,
  type VonHalskyEnvironment,
} from '../types/vonhalsky-config.types';

export interface VonHalskyConfigIssue {
  readonly path: string;
  readonly message: string;
}

export type VonHalskyConfigParseResult =
  | { readonly ok: true; readonly config: VonHalskyConnectionConfig }
  | { readonly ok: false; readonly issues: readonly VonHalskyConfigIssue[] };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isEnvironment(value: unknown): value is VonHalskyEnvironment {
  return (VonHalskyEnvironmentValues as readonly unknown[]).includes(value);
}

function readUuid(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return UUID_PATTERN.test(text) ? text : null;
}

export function parseVonHalskyConfig(raw: unknown): VonHalskyConfigParseResult {
  const source = asRecord(raw);
  const issues: VonHalskyConfigIssue[] = [];

  const environment = source.environment;
  if (!isEnvironment(environment)) {
    issues.push({
      path: 'environment',
      message: `must be one of: ${VonHalskyEnvironmentValues.join(', ')}`,
    });
  }

  const organizationId = readUuid(source.organizationId);
  if (organizationId === null) {
    issues.push({
      path: 'organizationId',
      message:
        'must be the Organization ID (a UUID) from Integrations -> API in the InPost Merchant Portal',
    });
  }

  // Blank means "not chosen", and core reads '' as an explicit opt-out.
  const catalog = source.masterCatalogConnectionId;
  const catalogIsBlank = catalog === undefined || catalog === null || catalog === '';
  const masterCatalogConnectionId = catalogIsBlank ? null : readUuid(catalog);
  if (!catalogIsBlank && masterCatalogConnectionId === null) {
    issues.push({ path: 'masterCatalogConnectionId', message: 'must be a valid UUID' });
  }

  if (!isEnvironment(environment) || organizationId === null || issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, config: { environment, organizationId, masterCatalogConnectionId } };
}

/**
 * The issues an update raises against the fields that name the store, or an
 * empty list. A stored value that is missing or unreadable may change, so a
 * connection saved without one can still be repaired.
 */
export function fixedStoreIssues(config: unknown, previous: unknown): VonHalskyConfigIssue[] {
  const next = asRecord(config);
  const before = asRecord(previous);
  const issues: VonHalskyConfigIssue[] = [];

  const environmentBefore = before.environment;
  const environmentAfter = next.environment;
  if (
    isEnvironment(environmentBefore) &&
    isEnvironment(environmentAfter) &&
    environmentBefore !== environmentAfter
  ) {
    issues.push({
      path: 'environment',
      message: `cannot change from ${environmentBefore} to ${environmentAfter}: stage and production are separate stores; add a new connection for the other one`,
    });
  }

  const organizationBefore = readUuid(before.organizationId);
  const organizationAfter = readUuid(next.organizationId);
  if (
    organizationBefore !== null &&
    organizationAfter !== null &&
    organizationBefore.toLowerCase() !== organizationAfter.toLowerCase()
  ) {
    issues.push({
      path: 'organizationId',
      message:
        'cannot change: another Organization ID is another store; add a new connection for it',
    });
  }
  return issues;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return (typeof value === 'object' && value !== null ? value : {}) as Readonly<
    Record<string, unknown>
  >;
}
