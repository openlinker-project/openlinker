/**
 * Release center OMS routing state (#4452)
 *
 * Whether OpenLinker routes orders, as the release center reads it: shared by
 * the bell (step instances, showcases) and the update dialog (step rows), so a
 * step's `appliesWhen` / `importance` see the same answer on both surfaces.
 *
 * @module features/release-center/hooks
 */
import { useOmsRoutingState, type OmsRoutingState } from '../../fulfillment-authority';
import { useSession } from '../../../shared/auth/use-session';
import { useReleaseCenterAccess } from './use-release-center-access';

export function useReleaseOmsRouting(): OmsRoutingState {
  const { canRead } = useReleaseCenterAccess();
  const { session } = useSession();
  const role = session.status === 'authenticated' ? session.user?.role : undefined;
  // The API answers the routing status to these roles only; for anyone else it stays `unknown`.
  return useOmsRoutingState({
    enabled: canRead && (role === 'admin' || role === 'operator' || role === 'viewer'),
  });
}
