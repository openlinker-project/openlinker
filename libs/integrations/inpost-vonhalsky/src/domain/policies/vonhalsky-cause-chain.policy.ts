/**
 * InPost Von Halsky Cause Chain Policy
 *
 * An adapter may wrap a client error in its own. Both classifiers look through
 * the `cause` chain with this one function, so they always judge the same
 * error.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
const MAX_CAUSE_DEPTH = 5;

/** The first error in the chain that `matches`, or null. */
export function findInCauseChain<T>(
  error: unknown,
  matches: (candidate: unknown) => candidate is T,
): T | null {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (matches(current)) {
      return current;
    }
    if (!(current instanceof Error)) {
      return null;
    }
    current = current.cause;
  }
  return null;
}
