/**
 * ChannelWritesOffNotice (#4775)
 *
 * The offer list states which channels get no stock or no prices from
 * OpenLinker (`sendsStock` / `sendsPrices` on the connection), so an operator
 * looking at a listing whose quantity or price did not move knows why. One
 * line per channel, each linking to the switches on the connection page.
 * Renders nothing while every channel gets both.
 *
 * @module features/listings/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { interpolate, useMessages } from '../../../shared/i18n';
import { Alert } from '@openlinker/ui';
import { sendsPricesTo, sendsStockTo, type Connection } from '../../connections';

export interface ChannelWritesOffNoticeProps {
  connections: readonly Connection[];
}

export function ChannelWritesOffNotice({ connections }: ChannelWritesOffNoticeProps): ReactElement | null {
  const copy = useMessages('listings').channelWritesOff;
  const off = connections
    .map((connection) => {
      const stock = !sendsStockTo(connection);
      const prices = !sendsPricesTo(connection);
      const template = stock && prices ? copy.both : stock ? copy.stock : prices ? copy.prices : null;
      return template === null ? null : { connection, line: interpolate(template, { connection: connection.name }) };
    })
    .filter((entry): entry is { connection: Connection; line: string } => entry !== null);
  if (off.length === 0) return null;

  return (
    <Alert tone="info" title={copy.title} data-testid="channel-writes-off-notice">
      <ul className="channel-writes-off">
        {off.map(({ connection, line }) => (
          <li key={connection.id}>
            {line}{' '}
            <Link to={`/connections/${connection.id}#channel-writes`}>{copy.change}</Link>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
