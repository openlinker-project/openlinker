/**
 * InPost Von Halsky Config Policy
 *
 * Parses `Connection.config`, naming every field it refuses. The config shape
 * validator (a save) and the client builder (a call) share it, so the two
 * cannot disagree. Unknown keys are left alone, because the host stores its
 * own keys in the same object.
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
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Readonly<
    Record<string, unknown>
  >;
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

  // Real money depends on it, so a value that only looks like "yes" is refused.
  const refundsThroughInpost = source.refundsThroughInpost ?? false;
  if (typeof refundsThroughInpost !== 'boolean') {
    issues.push({ path: 'refundsThroughInpost', message: 'must be true or false' });
  }

  if (
    !isEnvironment(environment) ||
    organizationId === null ||
    typeof refundsThroughInpost !== 'boolean' ||
    issues.length > 0
  ) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    config: { environment, organizationId, masterCatalogConnectionId, refundsThroughInpost },
  };
}
