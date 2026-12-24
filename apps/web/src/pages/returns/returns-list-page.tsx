/**
 * Returns List Page (#3080, rebuilt for #4624 E7)
 *
 * The returns and complaints list from the RMA v2 mockup. The page decides who
 * may write; the list itself lives in the feature.
 *
 * @module apps/web/src/pages/returns
 */
import type { ReactElement } from 'react';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { useDemoMode } from '../../features/system';
import { ReturnsListView } from '../../features/returns';

export function ReturnsListPage(): ReactElement {
  const demoMode = useDemoMode();
  const writeAccess = useWriteAccess('orders:write', demoMode);
  return <ReturnsListView canWrite={writeAccess.canWrite} />;
}
