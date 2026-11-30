/**
 * Shipping notice list (#4381, #4382)
 *
 * "Powiadomienie o wysyłce": who OpenLinker tells the order shipped, and what
 * each one answered. Shared with the pack bench, which mounts it for its
 * closed-box screen. The error text is rendered only when a row carries it; the
 * server sends it to admins only, so this component never decides who may see it.
 *
 * @module features/orders/components
 */
import type { ReactElement } from 'react';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { usePlatforms } from '../../../shared/plugins';
import { ConnectionChip, readConnectionEnvironment, useConnectionsQuery } from '../../connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../mappings';
import type { ShippingNoticeRow } from './shipping-notice-list.types';

type Tone = 'ok' | 'wait' | 'warn' | 'err' | 'off';

const STATE_TONE = {
  pending: 'wait',
  ok: 'ok',
  rejected: 'err',
  retry: 'warn',
  unsupported: 'off',
} as const satisfies Record<NonNullable<ShippingNoticeRow['state']>, Tone>;

/** The connection as the platform-dotted chip, resolved from the one batched connections read. */
function NoticeChip({ connectionId }: { connectionId: string }): ReactElement {
  const connections = useConnectionsQuery();
  const platforms = usePlatforms();
  const connection = (connections.data ?? []).find((c) => c.id === connectionId);
  return (
    <ConnectionChip
      connectionId={connectionId}
      name={connection?.name ?? null}
      loading={connections.isLoading}
      channel={{
        platformType: connection?.platformType,
        label: connection ? resolvePlatformLabel(platforms, connection.platformType) : null,
        shortLabel: connection ? resolvePlatformShortLabel(platforms, connection.platformType) : null,
        environment: readConnectionEnvironment(connection?.config),
      }}
    />
  );
}

export function ShippingNoticeList({
  entries,
  showErrorDetail,
  title,
}: {
  entries: readonly ShippingNoticeRow[];
  /** The server sends `errorDetail` to admins only; this is the second lock, for a caller that knows better. */
  showErrorDetail: boolean;
  title?: string;
}): ReactElement | null {
  const copy = useMessages('orders').shippingNotice;
  const format = useFormat();
  if (entries.length === 0) return null;

  const stored = entries.some((row) => row.state !== null);
  const source = entries.find((row) => row.role === 'source');
  const lead =
    source?.state === 'unsupported'
      ? copy.leadUnsupported
      : stored
        ? copy.leadAfter
        : copy.leadBefore;
  const sourceRejected = entries.find((row) => row.role === 'source' && row.state === 'rejected');
  const mirrorRejected = entries.find((row) => row.role === 'mirror' && row.state === 'rejected');

  const outcome = (row: ShippingNoticeRow): { tone: Tone; text: string } | null => {
    if (row.state === null) return null;
    const text =
      row.state === 'ok'
        ? interpolate(copy.states.ok, { time: row.at ? format.time(row.at) : '' })
        : copy.states[row.state];
    return { tone: STATE_TONE[row.state], text };
  };

  return (
    <div className="shipping-notice">
      <h3 className="shipping-notice__title">{title ?? copy.title}</h3>
      <p className="shipping-notice__fine">{lead}</p>
      <ul className="shipping-notice__list">
        {entries.map((row) => {
          const result = outcome(row);
          return (
            <li key={row.connectionId} className="shipping-notice__row">
              <span className="shipping-notice__name">
                <NoticeChip connectionId={row.connectionId} />
                <small>{row.role === 'source' ? copy.roleSource : copy.roleMirror}</small>
              </span>
              {result ? (
                <span className="shipping-notice__result">
                  <i className={`shipping-notice__dot shipping-notice__dot--${result.tone}`} aria-hidden="true" />
                  {result.text}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {sourceRejected ? (
        <p className="shipping-notice__fine">
          {copy.fineSourceRejected}
          {showErrorDetail && sourceRejected.errorDetail ? <code> {sourceRejected.errorDetail}</code> : null}
        </p>
      ) : null}
      {mirrorRejected ? (
        <p className="shipping-notice__fine">
          {copy.fineMirrorRejected}
          {showErrorDetail && mirrorRejected.errorDetail ? <code> {mirrorRejected.errorDetail}</code> : null}
        </p>
      ) : null}
    </div>
  );
}
