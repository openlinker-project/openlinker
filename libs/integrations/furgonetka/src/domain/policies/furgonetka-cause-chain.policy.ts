/**
 * Furgonetka Cause Chain Policy
 *
 * Walks an error and its `cause` chain, a bounded number of levels deep, and
 * returns the first answer that is not `null`. A handler may wrap a Furgonetka
 * exception before the job runner classifies it.
 *
 * @module libs/integrations/furgonetka/src/domain/policies
 */
const MAX_CAUSE_DEPTH = 5;

export function firstInCauseChain<T>(cause: unknown, pick: (error: unknown) => T | null): T | null {
  let current: unknown = cause;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    const answer = pick(current);
    if (answer !== null) {
      return answer;
    }
    if (!(current instanceof Error)) {
      return null;
    }
    current = current.cause;
  }
  return null;
}
