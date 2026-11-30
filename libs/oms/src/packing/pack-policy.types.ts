/**
 * Pack Policy Config
 *
 * The company's packing rules for every bench of one OMS (holder) connection
 * (#4387, ADR-045 amendment): what is checked before "Mark as done", what the
 * bench opens after it, and what a packer does when a product cannot be found.
 * Stored as `Connection.config.packPolicy` (JSONB, no migration), the
 * `stockSafetyBuffer` / `autoDispatch` precedent. "When the label is bought" is
 * NOT a key here: it is `autoDispatch.enabled`.
 *
 * Pure helpers, no I/O. The reader never throws and coerces field by field, so
 * one bad value cannot change the other two. The describer is the strict half,
 * used where there is an operator to tell (the connection write path).
 *
 * The browser cannot import this package (#591), so the value lists are mirrored
 * in `apps/web/src/features/packing-rules/lib/pack-policy.ts` and held identical
 * by `scripts/check-pack-policy-mirror.mjs`.
 *
 * @module libs/oms/src/packing
 */

/** Config key holding the pack policy on the OMS connection's `config`. */
export const PACK_POLICY_CONFIG_KEY = 'packPolicy';

/** What is checked before "Mark as done". */
export const PackDoneCheckValues = ['printed', 'none'] as const;
export type PackDoneCheck = (typeof PackDoneCheckValues)[number];

/** What the bench opens after "Mark as done". */
export const PackAfterDoneValues = ['stay', 'nextMine', 'nextFree'] as const;
export type PackAfterDone = (typeof PackAfterDoneValues)[number];

/** What a packer does when a product cannot be found. */
export const PackShelfValues = ['hold', 'report'] as const;
export type PackShelf = (typeof PackShelfValues)[number];

export interface PackPolicy {
  readonly doneCheck: PackDoneCheck;
  readonly afterDone: PackAfterDone;
  readonly shelf: PackShelf;
}

export const DEFAULT_PACK_POLICY: PackPolicy = {
  doneCheck: 'printed',
  afterDone: 'stay',
  shelf: 'hold',
};

/** One named problem with a submitted `packPolicy`, in the connection-config issue shape. */
export interface PackPolicyIssue {
  readonly path: string;
  readonly message: string;
}

const FIELD_VALUES = {
  doneCheck: PackDoneCheckValues,
  afterDone: PackAfterDoneValues,
  shelf: PackShelfValues,
} as const satisfies Record<keyof PackPolicy, readonly string[]>;

const FIELD_NAMES = Object.keys(FIELD_VALUES) as (keyof PackPolicy)[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick<T extends string>(values: readonly T[], candidate: unknown, fallback: T): T {
  return typeof candidate === 'string' && (values as readonly string[]).includes(candidate)
    ? (candidate as T)
    : fallback;
}

/**
 * Read the pack policy from a connection config. An absent or malformed key
 * yields the defaults, field by field; never throws.
 */
export function readPackPolicy(config: Record<string, unknown> | null | undefined): PackPolicy {
  const raw = config?.[PACK_POLICY_CONFIG_KEY];
  if (!isRecord(raw)) {
    return DEFAULT_PACK_POLICY;
  }
  return {
    doneCheck: pick(PackDoneCheckValues, raw.doneCheck, DEFAULT_PACK_POLICY.doneCheck),
    afterDone: pick(PackAfterDoneValues, raw.afterDone, DEFAULT_PACK_POLICY.afterDone),
    shelf: pick(PackShelfValues, raw.shelf, DEFAULT_PACK_POLICY.shelf),
  };
}

/**
 * Describe what is wrong with a submitted config's `packPolicy`, or `null` when
 * it is fine. An absent key (or `null`, the cleared-knob convention) is fine:
 * every existing OMS connection carries none. Reports the FIRST problem only,
 * naming `packPolicy.<field>`, and never echoes the submitted value.
 */
export function describeInvalidPackPolicy(
  config: Record<string, unknown> | null | undefined
): PackPolicyIssue | null {
  const raw = config?.[PACK_POLICY_CONFIG_KEY];
  if (raw === undefined || raw === null) {
    return null;
  }
  if (!isRecord(raw)) {
    return { path: PACK_POLICY_CONFIG_KEY, message: 'must be an object' };
  }
  for (const key of Object.keys(raw)) {
    if (!(FIELD_NAMES as string[]).includes(key)) {
      return {
        path: `${PACK_POLICY_CONFIG_KEY}.${key}`,
        message: `is not a known field (expected: ${FIELD_NAMES.join(', ')})`,
      };
    }
  }
  for (const field of FIELD_NAMES) {
    const value = raw[field];
    if (value === undefined) continue;
    const allowed: readonly string[] = FIELD_VALUES[field];
    if (typeof value !== 'string' || !allowed.includes(value)) {
      return {
        path: `${PACK_POLICY_CONFIG_KEY}.${field}`,
        message: `must be one of: ${allowed.join(', ')}`,
      };
    }
  }
  return null;
}
