/**
 * Record Return Dialog (#3084, rebuilt for #4624 E5)
 *
 * A return or complaint the channel never reported, recorded by hand: find the
 * order, tick what comes back, say how it comes back.
 *
 * - The order is FOUND, not typed: the search reads the order list, so the
 *   channel is the order's own and can no longer disagree with it.
 * - "How it comes back" has a real effect, never only a label: an InPost code
 *   buys a return label to the shop's locker right after the return is saved;
 *   "does not need to come back" marks every line not returned, so the return
 *   leaves the receiving queue.
 * - The label and the not-returned writes follow the record and cannot undo
 *   it. When one fails the return still exists, and the dialog says so rather
 *   than reporting the whole action failed.
 *
 * @module apps/web/src/features/returns/components
 */
import { useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
  SegmentedControl,
} from '@openlinker/ui';
import { useApiClient } from '../../../app/api/api-client-provider';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { formatDayMonth } from '../../../shared/format/format-date';
import { formatAmount } from '../../../shared/format/format-amount';
import { useConnectionsQuery } from '../../connections';
import { parseOrderSnapshot, useOrderRowsQuery, type OrderRecord } from '../../orders';
import { useRecordReturnMutation } from '../hooks/use-record-return-mutation';
import { readRecordRefusalReason } from '../lib/record-error';
import { Choice } from './receive/receive-shared';

const MIN_QUERY = 2;
const MAX_HITS = 6;
/** The shop's locker is the same for every return, so the last one is offered again. */
const LOCKER_KEY = 'openlinker.returnLocker';

type How = 'inpost' | 'self' | 'none';

interface RecordReturnDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the return is recorded - the caller's cue to refresh its own view. */
  onRecorded?: (returnId: string) => void;
}

export function RecordReturnDialog({
  open,
  onOpenChange,
  onRecorded,
}: RecordReturnDialogProps): ReactElement {
  const copy = useMessages('returns').recordReturnDialog;
  const plural = usePlural();
  const api = useApiClient();
  const connections = useConnectionsQuery();
  const mutation = useRecordReturnMutation();

  const [q, setQ] = useState('');
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [kind, setKind] = useState<'return' | 'complaint'>('return');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [how, setHow] = useState<How>('inpost');
  const [locker, setLocker] = useState(() => window.localStorage.getItem(LOCKER_KEY) ?? '');
  const [overReturned, setOverReturned] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const term = q.trim();
  const search = useOrderRowsQuery(
    { search: term },
    { limit: MAX_HITS },
    { enabled: order === null && term.length >= MIN_QUERY }
  );
  const inpost = (connections.data ?? []).find(
    (c) => c.platformType === 'inpost' && c.enabledCapabilities.includes('ShippingProviderManager')
  );
  // Without an InPost connection the first option is not offered at all.
  const howValue: How = how === 'inpost' && !inpost ? 'self' : how;
  const parsed = order ? parseOrderSnapshot(order.orderSnapshot) : null;
  const items = parsed?.items ?? [];
  const chosen = items.filter((i) => picked[i.id]);
  const channelOf = (connectionId: string): string | undefined =>
    connections.data?.find((c) => c.id === connectionId)?.name;
  const buyerOf = (p: ReturnType<typeof parseOrderSnapshot>): string =>
    [p.shippingAddress?.firstName, p.shippingAddress?.lastName].filter(Boolean).join(' ');

  function reset(): void {
    setQ('');
    setOrder(null);
    setKind('return');
    setPicked({});
    setHow('inpost');
    setOverReturned(false);
    setFollowUpError(null);
    mutation.reset();
  }

  function close(): void {
    reset();
    onOpenChange(false);
  }

  function choose(next: OrderRecord): void {
    const lines = parseOrderSnapshot(next.orderSnapshot).items;
    setOrder(next);
    // One line is the obvious answer; with several the operator says which.
    setPicked(lines.length === 1 ? { [lines[0].id]: true } : {});
  }

  const submit = (acknowledgeOverReturn: boolean): void => {
    if (order === null || chosen.length === 0 || busy) return;
    setFollowUpError(null);
    mutation.mutate(
      {
        internalOrderId: order.internalOrderId,
        sourceConnectionId: order.sourceConnectionId,
        ...(acknowledgeOverReturn ? { acknowledgeOverReturn: true } : {}),
        ...(kind === 'complaint' ? { kind: 'complaint' as const } : {}),
        lines: chosen.map((i) => ({
          sku: i.sku ?? null,
          name: i.name ?? null,
          reason: kind === 'complaint' ? 'defective' : 'withdrawal',
          quantityAdvised: i.quantity,
        })),
      },
      {
        onSuccess: (result) => void followUp(result.returnId),
        onError: (error) => {
          if (readRecordRefusalReason(error) === 'over-returned') setOverReturned(true);
        },
      }
    );
  };

  async function followUp(returnId: string): Promise<void> {
    setBusy(true);
    try {
      if (howValue === 'inpost' && inpost) {
        window.localStorage.setItem(LOCKER_KEY, locker.trim());
        await api.returns.issueReturnLabel(returnId, {
          connectionId: inpost.id,
          receivingPointId: locker.trim(),
          template: 'small',
        });
      }
      if (howValue === 'none') {
        const detail = await api.returns.get(returnId);
        for (const line of detail.lines)
          await api.returns.markLineNotReturned(returnId, line.id, {});
      }
    } catch (error) {
      setBusy(false);
      onRecorded?.(returnId);
      setFollowUpError(
        interpolate(copy.followUpFailed, { message: describeApiError(error, 'returns') })
      );
      return;
    }
    setBusy(false);
    onRecorded?.(returnId);
    close();
  }

  const pending = mutation.isPending || busy;
  const hits = order === null && term.length >= MIN_QUERY ? search.data?.items ?? [] : [];
  const canSubmit =
    order !== null &&
    chosen.length > 0 &&
    !(howValue === 'inpost' && locker.trim() === '') &&
    followUpError === null;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : !pending && close())}>
      <DialogContent
        className="rv-dialog"
        onOpenAutoFocus={(e) => order !== null && e.preventDefault()}
      >
        <DialogTitle>{kind === 'complaint' ? copy.titleComplaint : copy.title}</DialogTitle>
        {order !== null && parsed !== null ? (
          <DialogDescription>
            {copy.orderPrefix}{' '}
            <span className="rv-mono">#{parsed.orderNumber ?? order.internalOrderId}</span>
            {[buyerOf(parsed), channelOf(order.sourceConnectionId)]
              .filter(Boolean)
              .map((part) => `, ${part}`)
              .join('')}{' '}
            <button
              type="button"
              className="rv-link rv-link--quiet"
              disabled={pending}
              onClick={() => setOrder(null)}
            >
              {copy.changeOrder}
            </button>
          </DialogDescription>
        ) : (
          <DialogDescription>{copy.findOrder}</DialogDescription>
        )}

        {order === null ? (
          <div className="rv-field">
            <Input
              aria-label={copy.searchLabel}
              placeholder={copy.searchLabel}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoComplete="off"
            />
            {hits.length > 0 ? (
              <ul className="rv-hits">
                {hits.map((hit) => {
                  const p = parseOrderSnapshot(hit.orderSnapshot);
                  const units = p.items.reduce((n, i) => n + i.quantity, 0);
                  const when = p.placedAt ?? hit.createdAt;
                  const meta = [
                    channelOf(hit.sourceConnectionId),
                    plural(units, copy.products, { n: units }),
                    when ? formatDayMonth(when) : null,
                  ]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <li key={hit.internalOrderId}>
                      <span className="rv-mono">#{p.orderNumber ?? hit.internalOrderId}</span>
                      <b>{buyerOf(p)}</b>
                      <span className="rv-muted">{meta}</span>
                      <Button tone="secondary" onClick={() => choose(hit)}>
                        {copy.pickOrder}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {term.length >= MIN_QUERY && search.isSuccess && hits.length === 0 ? (
              <p className="rv-hint">{copy.noOrder}</p>
            ) : null}
          </div>
        ) : (
          <>
            <div className="rv-field">
              <span>{copy.kindLabel}</span>
              <SegmentedControl
                aria-label={copy.kindLabel}
                options={[
                  { value: 'return', label: copy.kindReturn },
                  { value: 'complaint', label: copy.kindComplaint },
                ]}
                value={kind}
                onChange={setKind}
              />
            </div>
            <fieldset className="rv-choice">
              <legend>{copy.whatReturns}</legend>
              <ul className="rv-pick">
                {items.map((i) => (
                  <li key={i.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!picked[i.id]}
                        onChange={(e) => setPicked({ ...picked, [i.id]: e.target.checked })}
                      />
                      <span>
                        {i.quantity > 1
                          ? interpolate(copy.lineQty, {
                              name: i.name ?? i.sku ?? i.id,
                              n: i.quantity,
                            })
                          : i.name ?? i.sku ?? i.id}
                      </span>
                      <span className="rv-lines__amt">
                        {formatAmount(i.price * i.quantity, parsed?.totals?.currency ?? 'PLN')}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
            <Choice<How>
              name="how"
              label={copy.howLabel}
              value={howValue}
              onChange={setHow}
              cols={1}
              options={[
                ...(inpost
                  ? [{ value: 'inpost' as const, label: copy.howInpost, hint: copy.howInpostHint }]
                  : []),
                { value: 'self' as const, label: copy.howSelf },
                { value: 'none' as const, label: copy.howNone },
              ]}
            />
            {howValue === 'inpost' ? (
              <div className="rv-field">
                <Input
                  aria-label={copy.lockerLabel}
                  placeholder={copy.lockerLabel}
                  value={locker}
                  onChange={(e) => setLocker(e.target.value)}
                  autoComplete="off"
                />
              </div>
            ) : null}
            {kind === 'complaint' ? <p className="rv-hint">{copy.complaintDue}</p> : null}
          </>
        )}

        {mutation.isError && readRecordRefusalReason(mutation.error) === 'contended' ? (
          <Alert tone="warning">{copy.contended}</Alert>
        ) : mutation.isError && readRecordRefusalReason(mutation.error) !== 'over-returned' ? (
          <Alert tone="error">
            {interpolate(copy.failed, { message: describeApiError(mutation.error, 'returns') })}
          </Alert>
        ) : null}
        {overReturned ? (
          <Alert tone="warning" title={copy.overReturnedTitle}>
            <p>{copy.overReturnedBody}</p>
            <Button type="button" tone="secondary" disabled={pending} onClick={() => submit(true)}>
              {copy.overReturnedConfirm}
            </Button>
          </Alert>
        ) : null}
        {followUpError !== null ? <Alert tone="warning">{followUpError}</Alert> : null}

        <DialogFooter>
          <Button tone="ghost" disabled={pending} onClick={close}>
            {followUpError !== null ? copy.close : copy.cancel}
          </Button>
          {followUpError === null ? (
            <Button tone="primary" disabled={!canSubmit || pending} onClick={() => submit(false)}>
              {kind === 'complaint' ? copy.confirmComplaint : copy.confirm}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
