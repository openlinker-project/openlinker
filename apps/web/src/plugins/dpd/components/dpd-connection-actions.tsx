/**
 * DPD Polska Connection Actions
 *
 * The handover protocol for the parcels collected from this DPD account.
 *
 * @module plugins/dpd/components
 */
import type { ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { HandoverProtocolAction } from '../../../features/shipments';

export function DpdConnectionActions({ connection, readOnly = false }: { connection: Connection; readOnly?: boolean }): ReactElement {
  return <HandoverProtocolAction connectionId={connection.id} carrierLabel="DPD" readOnly={readOnly} />;
}
