/**
 * Shipping notice list (#4381, #4382)
 *
 * "Powiadomienie o wysyłce": who OpenLinker tells the order shipped, and what
 * each one answered. Shared with the pack bench, which mounts it for its
 * closed-box screen. The error text is rendered only when a row carries it; the
 * server sends it to admins only, so this component never decides who may see it.
 *
 * #4465: each channel gets the number at its own moment, so a row can wait for
 * the parcel to be posted, and a channel can take the number while refusing the
 * status (`status-not-changed`). That refusal is named per channel with a link
 * to the channel's settings, separately from the tracking number.
 *
 * @module features/orders/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { OrderConnectionChip } from './order-connection-chip';
import type { ShippingNoticeRow } from './shipping-notice-list.types';

type Tone = 'ok' | 'wait' | 'warn' | 'err' | 'off';

const STATE_TONE = {
  pending: 'wait',
  'awaiting-handover': 'wait',
  ok: 'ok',
  rejected: 'err',
  retry: 'warn',
  stale: 'warn',
  unsupported: 'off',
} as const satisfies Record<NonNullable<ShippingNoticeRow['state']>, Tone>;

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
  const waiting = entries.some((row) => row.state === 'awaiting-handover');
  const lead =
    source?.state === 'unsupported'
      ? copy.leadUnsupported
      : waiting
        ? copy.leadAwaitingHandover
        : stored
          ? copy.leadAfter
          : copy.leadBefore;
  const sourceRejected = entries.find((row) => row.role === 'source' && row.state === 'rejected');
  const mirrorRejected = entries.find((row) => row.role === 'mirror' && row.state === 'rejected');

  const outcome = (row: ShippingNoticeRow): { tone: Tone; text: string } | null => {
    if (row.state === null) return null;
    const text =
      row.state === 'ok'
        ? row.warning === 'status-not-changed'
          ? copy.states.statusNotChanged
          : interpolate(copy.states.ok, { time: row.at ? format.time(row.at) : '' })
        : copy.states[row.state];
    return { tone: row.state === 'ok' && row.warning ? 'warn' : STATE_TONE[row.state], text };
  };
  // One line per kind of gap, not per row: two channels missing a mapping need one fix.
  // `status-not-changed` is named per channel below: its fix is in that channel's own settings.
  const warnings = [
    ...new Set(
      entries.flatMap((row) =>
        row.state === 'ok' && row.warning && row.warning !== 'status-not-changed' ? [row.warning] : []
      )
    ),
  ];
  const statusRefused = entries.filter((row) => row.state === 'ok' && row.warning === 'status-not-changed');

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
                <OrderConnectionChip connectionId={row.connectionId} />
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
      {waiting ? <p className="shipping-notice__fine">{copy.fineAwaitingHandover}</p> : null}
      {statusRefused.map((row) => (
        <p key={row.connectionId} className="shipping-notice__fine" data-testid="shipping-notice-status-refused">
          {copy.warnings['status-not-changed']}{' '}
          <Link to={`/connections/${row.connectionId}/edit`}>{copy.pickOtherStatus}</Link>
        </p>
      ))}
      {warnings.map((warning) => (
        <p key={warning} className="shipping-notice__fine" data-testid="shipping-notice-warning">
          {copy.warnings[warning]}
        </p>
      ))}
      {mirrorRejected ? (
        <p className="shipping-notice__fine">
          {copy.fineMirrorRejected}
          {showErrorDetail && mirrorRejected.errorDetail ? <code> {mirrorRejected.errorDetail}</code> : null}
        </p>
      ) : null}
    </div>
  );
}
