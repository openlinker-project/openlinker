/**
 * Where "back to the app" goes (#4343)
 *
 * The page the user entered the bench from when the nav entry or a link into
 * `/bench` recorded it in `location.state.from`; otherwise `/orders`. Only an
 * in-app path is honoured: `state` is attacker-reachable through history, and a
 * leave button must never send someone off-site or in a loop onto the bench.
 *
 * @module apps/web/src/features/bench/lib
 */
export const BENCH_LEAVE_FALLBACK = '/orders';

export function resolveBenchLeaveTarget(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('from' in state)) {
    return BENCH_LEAVE_FALLBACK;
  }
  const from = (state as { readonly from: unknown }).from;
  if (typeof from !== 'string') return BENCH_LEAVE_FALLBACK;
  if (!from.startsWith('/') || from.startsWith('//')) return BENCH_LEAVE_FALLBACK;
  if (from === '/bench' || from.startsWith('/bench?') || from.startsWith('/bench/')) {
    return BENCH_LEAVE_FALLBACK;
  }
  return from;
}
