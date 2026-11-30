/**
 * Pack policy vocabulary (browser mirror)
 *
 * Mirrors `libs/oms/src/packing/pack-policy.types.ts` (#4393): the company's
 * packing rules stored as `Connection.config.packPolicy` on the OMS connection.
 * The browser cannot import `@openlinker/oms` (#591), so the value lists and the
 * defaults are copied here and held identical by
 * `scripts/check-pack-policy-mirror.mjs` under `pnpm check:invariants`.
 */

export const PACK_POLICY_CONFIG_KEY = 'packPolicy';

export const PackDoneCheckValues = ['printed', 'none'] as const;
export type PackDoneCheck = (typeof PackDoneCheckValues)[number];

export const PackAfterDoneValues = ['stay', 'nextMine', 'nextFree'] as const;
export type PackAfterDone = (typeof PackAfterDoneValues)[number];

export const PackShelfValues = ['hold', 'report'] as const;
export type PackShelf = (typeof PackShelfValues)[number];

export interface PackPolicy {
  readonly doneCheck: PackDoneCheck;
  readonly afterDone: PackAfterDone;
  readonly shelf: PackShelf;
}

export const DEFAULT_PACK_POLICY: PackPolicy = { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick<T extends string>(values: readonly T[], candidate: unknown, fallback: T): T {
  return typeof candidate === 'string' && (values as readonly string[]).includes(candidate)
    ? (candidate as T)
    : fallback;
}

/** Read the pack policy off a connection config; absent or malformed fields read as the defaults. */
export function readPackPolicy(config: Record<string, unknown> | null | undefined): PackPolicy {
  const raw = config?.[PACK_POLICY_CONFIG_KEY];
  if (!isRecord(raw)) return DEFAULT_PACK_POLICY;
  return {
    doneCheck: pick(PackDoneCheckValues, raw.doneCheck, DEFAULT_PACK_POLICY.doneCheck),
    afterDone: pick(PackAfterDoneValues, raw.afterDone, DEFAULT_PACK_POLICY.afterDone),
    shelf: pick(PackShelfValues, raw.shelf, DEFAULT_PACK_POLICY.shelf),
  };
}

/** True when any of the four rules differs from the defaults (office / printed / stay / hold). */
export function differsFromDefaults(
  config: Record<string, unknown> | null | undefined,
  labelAtAcceptance: boolean
): boolean {
  const policy = readPackPolicy(config);
  return (
    labelAtAcceptance ||
    policy.doneCheck !== DEFAULT_PACK_POLICY.doneCheck ||
    policy.afterDone !== DEFAULT_PACK_POLICY.afterDone ||
    policy.shelf !== DEFAULT_PACK_POLICY.shelf
  );
}
