/**
 * SelfDecrementingMasterNotice (#4775)
 *
 * A product master that takes units off its own stock for the orders it pulls
 * from its own channels (Base, declared by its adapter) must not run beside
 * the OpenLinker OMS: the OMS takes a routed order's units off the stock
 * owner too (#3453), so they would come off twice. Nothing refuses it; this
 * says it where the operator sets the connection up.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { Alert } from '@openlinker/ui';
import { isSelfDecrementingMaster, type Connection } from '../api/connections.types';

export interface SelfDecrementingMasterNoticeProps {
  connection: Connection;
  /** OpenLinker routes orders: the warning becomes the thing to fix now. */
  omsRoutingOn: boolean;
}

export function SelfDecrementingMasterNotice({
  connection,
  omsRoutingOn,
}: SelfDecrementingMasterNoticeProps): ReactElement | null {
  const copy = useMessages('connections').selfDecrementingMaster;
  if (!isSelfDecrementingMaster(connection)) return null;
  return (
    <Alert
      tone="warning"
      title={interpolate(omsRoutingOn ? copy.onTitle : copy.offTitle, { connection: connection.name })}
      data-testid="self-decrementing-master-notice"
    >
      {omsRoutingOn ? copy.onBody : copy.offBody}
    </Alert>
  );
}
