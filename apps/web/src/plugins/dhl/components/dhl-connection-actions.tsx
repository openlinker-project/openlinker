/**
 * DHL Parcel Connection Actions
 *
 * The handover protocol for the parcels collected from this DHL account. DHL
 * already produced one after a bulk label run; this makes it reachable for
 * labels bought one at a time too (#831).
 *
 * @module plugins/dhl/components
 */
import type { ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { HandoverProtocolAction } from '../../../features/shipments';

export function DhlConnectionActions({ connection, readOnly = false }: { connection: Connection; readOnly?: boolean }): ReactElement {
  return <HandoverProtocolAction connectionId={connection.id} carrierLabel="DHL" readOnly={readOnly} />;
}
