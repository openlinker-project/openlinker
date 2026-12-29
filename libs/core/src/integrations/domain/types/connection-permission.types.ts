/**
 * Connection Permission Types
 *
 * What a connection test found about the permissions a connection was granted
 * on the platform, beside the bare "the credentials work" answer (#4459).
 * A tester names every permission it can check in one run, and lists the ones
 * its platform does not let it check before first use, so an operator fixes
 * them all at once instead of one failed poll at a time.
 *
 * The rules that turn a declared requirement list into a report live here,
 * beside the types, per the pure-rule exception in engineering-standards.md.
 *
 * @module libs/core/src/integrations/domain/types
 */

export const PermissionAccessValues = ['read', 'write'] as const;
export type PermissionAccess = (typeof PermissionAccessValues)[number];

/**
 * Something the platform does not let a tester check before first use. The
 * frontend turns each kind into a generic hint; `label` carries the platform's
 * own word for the thing, when it has one.
 */
export const UncheckedPermissionKindValues = [
  /** Write level of the credentials: only a real write would show it. */
  'write-access',
  /** Account balance or credit, which the API does not expose. */
  'account-balance',
  /** Services in the carrier contract (cash on delivery, Saturday delivery...). */
  'contract-services',
  /** Rights of the operator account the credentials act as. */
  'operator-rights',
  /** Payer or billing number, checked only when a parcel is created. */
  'payer-id',
  /** Terms the account owner must accept in the platform's panel. */
  'terms-acceptance',
  /** A document lane (e.g. sending invoices on to KSeF) enabled in the provider. */
  'document-lane',
  /** A shared secret the platform's own module checks, not the API key. */
  'module-secret',
  /** A role whose absence the platform signals by omitting data, not by an error. */
  'buyer-data-role',
  /** The platform exposes no permission information for its keys at all. */
  'key-permissions',
] as const;
export type UncheckedPermissionKind = (typeof UncheckedPermissionKindValues)[number];

/** One permission the platform grants or withholds. */
export interface PermissionFinding {
  /** The platform's identifier (`payments`, `sale:offers:write`, `customers`). */
  code: string;
  /** The platform's own name for it, as its panel shows it. Data, not OL copy. */
  label: string;
  access: PermissionAccess;
  /** The OL capability that needs it, when one does. */
  capability?: string;
}

export interface UncheckedPermission {
  kind: UncheckedPermissionKind;
  /** The platform's word for the thing, when it has one. */
  label?: string;
}

export interface ConnectionPermissionReport {
  /** Not granted, and an enabled capability needs it. */
  missing: PermissionFinding[];
  /** Not granted; the connection works without it, with a limitation. */
  optional: PermissionFinding[];
  /** Cannot be checked before first use on this platform. */
  unchecked: UncheckedPermission[];
}

/**
 * A permission a tester checks, declared once per adapter. `capabilities`
 * scopes it: it is required only when one of them is enabled on the
 * connection, so a catalogue-only connection never fails on order scopes.
 * An empty list means "always needed".
 */
export interface RequiredPermission extends Omit<PermissionFinding, 'capability'> {
  capabilities: readonly string[];
  /** Missing it limits the connection but does not break it. */
  optional?: boolean;
}

/**
 * The declared permissions that apply to a connection with these capabilities
 * enabled. A connection with no enabled capabilities recorded (created before
 * capabilities were stamped) is treated as having all of them.
 */
export function selectRequiredPermissions(
  required: readonly RequiredPermission[],
  enabledCapabilities: readonly string[] | undefined
): RequiredPermission[] {
  if (enabledCapabilities === undefined || enabledCapabilities.length === 0) return [...required];
  return required.filter(
    (p) => p.capabilities.length === 0 || p.capabilities.some((c) => enabledCapabilities.includes(c))
  );
}

/**
 * Splits the applicable requirements by what the platform reported granted.
 * `isGranted` answers for one permission; it is never called for a
 * requirement that does not apply. With no capabilities recorded, a
 * capability-scoped permission is only `optional`: the connection may not use
 * that capability, so a legacy order-only connection must not fail on offer
 * scopes it never touches. An always-needed one still fails.
 */
export function buildPermissionReport(
  required: readonly RequiredPermission[],
  enabledCapabilities: readonly string[] | undefined,
  isGranted: (permission: RequiredPermission) => boolean,
  unchecked: readonly UncheckedPermission[] = []
): ConnectionPermissionReport {
  const missing: PermissionFinding[] = [];
  const optional: PermissionFinding[] = [];
  const capabilitiesUnknown = enabledCapabilities === undefined || enabledCapabilities.length === 0;
  for (const p of selectRequiredPermissions(required, enabledCapabilities)) {
    if (isGranted(p)) continue;
    const finding = toFinding(p, enabledCapabilities);
    const isOptional = p.optional === true || (capabilitiesUnknown && p.capabilities.length > 0);
    (isOptional ? optional : missing).push(finding);
  }
  return { missing, optional, unchecked: [...unchecked] };
}

/** True when the report leaves nothing the connection needs ungranted. */
export function isPermissionReportClean(report: ConnectionPermissionReport): boolean {
  return report.missing.length === 0;
}

function toFinding(
  p: RequiredPermission,
  enabledCapabilities: readonly string[] | undefined
): PermissionFinding {
  const capability =
    p.capabilities.find((c) => enabledCapabilities?.includes(c) ?? false) ?? p.capabilities[0];
  return {
    code: p.code,
    label: p.label,
    access: p.access,
    ...(capability === undefined ? {} : { capability }),
  };
}

/**
 * The one way a runtime error names a withheld permission (#4459), so the
 * Health tab can say which area to grant instead of "the platform refuses
 * access". Adapters put it at the start of the error message; the frontend
 * reads it back with the same pattern.
 */
export function missingPermissionErrorText(finding: Pick<PermissionFinding, 'label' | 'code'>, detail?: string): string {
  const head = `Missing permission: ${finding.label} (${finding.code})`;
  return detail === undefined || detail.length === 0 ? head : `${head}. ${detail}`;
}

/** Reads back what {@link missingPermissionErrorText} wrote, or null. */
export function parseMissingPermissionErrorText(message: string): { label: string; code: string } | null {
  const m = /Missing permission: (.+?) \(([^()]+)\)/.exec(message);
  return m === null ? null : { label: m[1], code: m[2] };
}
