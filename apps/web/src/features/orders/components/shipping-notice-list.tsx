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
 * #4692: a channel that finds the parcel by itself gets no notice at all. Its
 * row says whether the channel shows the parcel, and why it may not.
 *
 * With `retry` (the order page), a refused source row opens into the answer, the
 * most common cause and "Wyślij numer ponownie" (#4464); without it (the bench)
 * the refusal keeps its one line of fine print.
 *
 * @module features/orders/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { useParcelLinkChannels } from '../hooks/use-parcel-link-channels';
import { toParcelLinkRow } from '../lib/shipping-notice-rows';
import { OrderConnectionChip } from './order-connection-chip';
import { ShippingNoticeRetry } from './shipping-notice-retry';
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
  'awaiting-link': 'wait',
  linked: 'ok',
  'not-linked': 'err',
} as const satisfies Record<NonNullable<ShippingNoticeRow['state']>, Tone>;

export function ShippingNoticeList({
  entries: storedEntries,
  showErrorDetail,
  title,
  awaitingLabel = false,
  retry,
}: {
  entries: readonly ShippingNoticeRow[];
  /** The server sends `errorDetail` to admins only; this is the second lock, for a caller that knows better. */
  showErrorDetail: boolean;
  title?: string;
  /** The box is closed and has no label: the channel is told once it has one (#4659). */
  awaitingLabel?: boolean;
  /** Offer "Wyślij numer ponownie" on a refused source row (#4464). */
  retry?: { internalOrderId: string };
}): ReactElement | null {
  const copy = useMessages('orders').shippingNotice;
  const format = useFormat();
  const parcelLinks = useParcelLinkChannels();
  if (storedEntries.length === 0) return null;
  const entries = storedEntries.map((row) => (parcelLinks.has(row.connectionId) ? toParcelLinkRow(row) : row));

  const stored = entries.some((row) => row.state !== null);
  const source = entries.find((row) => row.role === 'source');
  const sourceLinks = source !== undefined && parcelLinks.has(source.connectionId);
  const notLinked = entries.filter((row) => row.state === 'not-linked');
  const waiting = entries.some((row) => row.state === 'awaiting-handover');
  const sourceRejected = entries.find((row) => row.role === 'source' && row.state === 'rejected');
  const mirrorRejected = entries.find((row) => row.role === 'mirror' && row.state === 'rejected');
  // "Nic tu nie trzeba robić" must not sit above a refusal (#4464), and neither
  // may "waiting for the handover" (#4465).
  const lead =
    source?.state === 'unsupported'
      ? copy.leadUnsupported
      : sourceRejected
        ? copy.leadSourceRejected
        : mirrorRejected
          ? copy.leadMirrorRejected
          : waiting
            ? copy.leadAwaitingHandover
            : sourceLinks
              ? copy.leadParcelLink
              : stored
                ? copy.leadAfter
                : awaitingLabel
                  ? copy.leadAwaitingLabel
                  : copy.leadBefore;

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
          const open = retry !== undefined && row === sourceRejected;
          const head = (
            <>
              <span className="shipping-notice__name">
                <OrderConnectionChip connectionId={row.connectionId} />
                <small>
                  {parcelLinks.has(row.connectionId)
                    ? copy.roleParcelLink
                    : row.role === 'source'
                      ? copy.roleSource
                      : copy.roleMirror}
                </small>
              </span>
              {result ? (
                <span className="shipping-notice__result">
                  <i className={`shipping-notice__dot shipping-notice__dot--${result.tone}`} aria-hidden="true" />
                  {result.text}
                </span>
              ) : null}
            </>
          );
          return (
            <li
              key={row.connectionId}
              className={['shipping-notice__row', open ? 'shipping-notice__row--open' : ''].filter(Boolean).join(' ')}
            >
              {open ? (
                <>
                  <div className="shipping-notice__head">{head}</div>
                  <ShippingNoticeRetry
                    internalOrderId={retry.internalOrderId}
                    row={row}
                    showErrorDetail={showErrorDetail}
                  />
                </>
              ) : (
                head
              )}
            </li>
          );
        })}
      </ul>
      {sourceRejected && retry === undefined ? (
        <p className="shipping-notice__fine">
          {copy.fineSourceRejected}
          {showErrorDetail && sourceRejected.errorDetail ? <code> {sourceRejected.errorDetail}</code> : null}
        </p>
      ) : null}
      {notLinked.map((row) => (
        <p key={row.connectionId} className="shipping-notice__fine" data-testid="shipping-notice-not-linked">
          {parcelLinks.get(row.connectionId) ?? copy.fineNotLinked}
        </p>
      ))}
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
