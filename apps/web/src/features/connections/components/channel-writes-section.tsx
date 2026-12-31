/**
 * ChannelWritesSection (#4775)
 *
 * Two switches on a sales channel: does OpenLinker send it stock, and does it
 * send it prices (`config.sendStock` / `config.sendPrices`). A channel being
 * moved over from another system (Base) is linked to OpenLinker products
 * first and gets stock and prices only once the other system has stopped
 * sending them.
 *
 * Shown for a connection that can receive stock or prices (`OfferManager` or
 * `ProductPublisher` supported). Each switch saves on change through
 * `configPatch`, which merges the one key and keeps every other config key,
 * like the role switches above it. The current values come from
 * `sendsStock` / `sendsPrices` on the connection, which every role can read.
 *
 * @module features/connections/components
 */
import { useState, type ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { Alert, Switch } from '@openlinker/ui';
import { useDemoMode } from '../../system';
import { sendsPricesTo, sendsStockTo, type Connection } from '../api/connections.types';
import { useUpdateConnectionMutation } from '../hooks/use-update-connection-mutation';

/** Anchor the "Turn on stock sync" links land on. */
export const CHANNEL_WRITES_ANCHOR = 'channel-writes';

/** Mirrors core's `SEND_STOCK_CONFIG_KEY` / `SEND_PRICES_CONFIG_KEY` (`check-channel-writes-mirror.mjs`). */
const SEND_STOCK_CONFIG_KEY = 'sendStock';
const SEND_PRICES_CONFIG_KEY = 'sendPrices';

type ChannelWriteKey = typeof SEND_STOCK_CONFIG_KEY | typeof SEND_PRICES_CONFIG_KEY;

export interface ChannelWritesSectionProps {
  connection: Connection;
}

export function ChannelWritesSection({ connection }: ChannelWritesSectionProps): ReactElement | null {
  const copy = useMessages('connections').channelWrites;
  const update = useUpdateConnectionMutation();
  const write = useWriteAccess('connections:write', useDemoMode());
  const [pending, setPending] = useState<ChannelWriteKey | null>(null);

  const supported = connection.supportedCapabilities;
  if (!supported.includes('OfferManager') && !supported.includes('ProductPublisher')) return null;

  const rows: { key: ChannelWriteKey; on: boolean; title: string; onHelp: string; offHelp: string }[] = [
    {
      key: SEND_STOCK_CONFIG_KEY,
      on: sendsStockTo(connection),
      title: copy.stock.title,
      onHelp: copy.stock.on,
      offHelp: copy.stock.off,
    },
    {
      key: SEND_PRICES_CONFIG_KEY,
      on: sendsPricesTo(connection),
      title: copy.prices.title,
      onHelp: copy.prices.on,
      offHelp: copy.prices.off,
    },
  ];

  async function toggle(key: ChannelWriteKey, next: boolean): Promise<void> {
    setPending(key);
    try {
      await update.mutateAsync({
        connectionId: connection.id,
        input: { configPatch: { [key]: next } },
      });
    } catch {
      // update.error renders below
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="channel-writes" id={CHANNEL_WRITES_ANCHOR} data-testid="channel-writes-section">
      <p className="channel-writes__title">{copy.title}</p>
      <ul className="capability-list">
        {rows.map((row) => {
          const id = `channel-writes-${connection.id}-${row.key}`;
          return (
            <li key={row.key} className="capability-list__item capability-list__item--switch">
              <div className="capability-list__text">
                <span id={`${id}-label`} className="capability-list__label">
                  {row.title}
                </span>
                <p className="capability-list__help muted-text">{row.on ? row.onHelp : row.offHelp}</p>
              </div>
              <Switch
                id={id}
                aria-labelledby={`${id}-label`}
                data-testid={`channel-writes-${row.key}`}
                checked={row.on}
                disabled={!write.canWrite || pending !== null || update.isPending}
                onCheckedChange={(next) => void toggle(row.key, next)}
              />
            </li>
          );
        })}
      </ul>
      {update.error ? (
        <Alert tone="error" title={copy.errorTitle}>
          {describeApiError(update.error, 'connections')}
        </Alert>
      ) : null}
    </div>
  );
}
