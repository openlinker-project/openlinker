/**
 * InPost Connection Actions
 *
 * The handover protocol beside the existing webhook runbook (#768).
 *
 * @module plugins/inpost/components
 */
import type { ReactElement } from 'react';
import type { Connection } from '../../../features/connections';
import { HandoverProtocolAction } from '../../../features/shipments';
import { InpostWebhookRunbook } from './inpost-webhook-runbook';

export function InpostConnectionActions({ connection, readOnly = false }: { connection: Connection; readOnly?: boolean }): ReactElement {
  return (
    <>
      <HandoverProtocolAction connectionId={connection.id} carrierLabel="InPost" readOnly={readOnly} />
      <InpostWebhookRunbook connection={connection} />
    </>
  );
}
