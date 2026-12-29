/**
 * Return receive page (#4624 E3)
 *
 * `/returns/receive` - receiving returned parcels. The screen is the whole page,
 * as in the RMA v2 mockup: no page header, the parcel switcher is on top.
 *
 * @module apps/web/src/pages/returns
 */
import type { ReactElement } from 'react';
import { ReturnReceiveScreen } from '../../features/returns';

export function ReturnReceivePage(): ReactElement {
  return <ReturnReceiveScreen />;
}
