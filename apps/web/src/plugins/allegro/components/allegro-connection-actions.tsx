/**
 * Allegro Connection Actions
 *
 * The handover protocol for parcels sent with "Wysyłam z Allegro" (#831). Only
 * on a connection that ships: an Allegro connection used purely as a sales
 * channel has no parcels to hand over.
 *
 * @module plugins/allegro/components
 */
import type { ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { HandoverProtocolAction } from '../../../features/shipments';
import { useAllegroMessages } from '../messages';

export function AllegroConnectionActions({ connection, readOnly = false }: { connection: Connection; readOnly?: boolean }): ReactElement | null {
  const copy = useAllegroMessages().handoverProtocol;
  if (!connection.enabledCapabilities.includes('ShippingProviderManager')) return null;
  return <HandoverProtocolAction connectionId={connection.id} carrierLabel="Allegro" note={copy.note} readOnly={readOnly} />;
}
