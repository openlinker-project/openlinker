/**
 * SalesDocumentModeDialog (#4437, round 11)
 *
 * A change of when an issuer issues says what it does before it does it: how many waiting orders
 * the issuer would take now wait for the Issue button, go into the next batch, or get their
 * document right after saving. Issued documents never change. The count is the order check's
 * waiting outcomes routed to this issuer.
 *
 * @module features/sales-documents/components
 */
import { useRef, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { interpolate, renderRich, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import type { SalesDocumentIssueMode } from '../api/sales-document-channel.types';
import { useSalesDocumentBatchOverviewQuery } from '../hooks/use-sales-document-batch-overview-query';
import { useSalesDocumentOrderCheckQuery } from '../hooks/use-sales-document-order-check-query';
import { useModal } from '../lib/use-modal';
import type { SalesDocumentProvider } from '../lib/use-sales-document-connections';
import { batchSlotWhen } from '../lib/batch-slot-when';

export interface SalesDocumentModeDialogProps {
  provider: SalesDocumentProvider;
  to: SalesDocumentIssueMode;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function SalesDocumentModeDialog({
  provider,
  to,
  busy,
  onConfirm,
  onClose,
}: SalesDocumentModeDialogProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const md = copy.connections.modeDialog;
  const plural = usePlural();
  const format = useFormat();
  const box = useRef<HTMLDivElement>(null);
  useModal(box, '[data-autofocus]', onClose);
  const waitingQ = useSalesDocumentOrderCheckQuery({ tab: 'waiting' });
  const overview = useSalesDocumentBatchOverviewQuery(provider.id);
  const n = (waitingQ.data?.summary.outcomes ?? [])
    .filter((o) => o.decision.kind !== 'unresolved' && o.decision.connectionId === provider.id)
    .reduce((sum, o) => sum + o.count, 0);
  const schedules = overview.data?.schedules ?? [];
  const next = schedules
    .flatMap((s) => s.nextSlots)
    .map((s) => s.slotAt)
    .sort()[0];
  // A daily schedule is said as the mockup says it ("raz dziennie o 23:00"); others keep the general line.
  const daily = schedules.find((s) => s.frequency === 'daily' && s.time);
  const name = provider.connection.name;
  const how = copy.common.issueModeShort[to].toLowerCase();
  const b = { b: (chunk: string) => <b>{chunk}</b> };
  const effect =
    waitingQ.data === undefined
      ? md.counting
      : to === 'manual'
        ? renderRich(n ? plural(n, md.manual) : md.manualNone, b, { name })
        : to === 'batch'
          ? renderRich(
              next
                ? n
                  ? plural(n, md.batchAt)
                  : md.batchAtNone
                : n
                  ? plural(n, md.batch)
                  : md.batchNone,
              b,
              { when: next ? batchSlotWhen(next, new Date(), copy.connections.hint, format) : '' }
            )
          : renderRich(n ? plural(n, md.auto) : md.autoNone, b, {});

  return createPortal(
    <div className="sd-root">
      <div
        className="sd-scrim sd-scrim--center"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={box}
          className="sd-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sd-mode-t"
          aria-describedby="sd-mode-d"
        >
          <h2 id="sd-mode-t">{interpolate(md.title, { name, how })}</h2>
          <p id="sd-mode-d">{effect}</p>
          <p className="sd-dialog__hint">
            {interpolate(md.hint, {
              hint:
                to === 'batch' && daily?.time
                  ? interpolate(copy.connections.hint.batchDaily, { time: daily.time })
                  : copy.connections.hint[to === 'batch' ? 'batchShort' : to],
            })}
          </p>
          <div className="sd-dialog__act">
            <Button tone="secondary" onClick={onClose} data-autofocus>
              {copy.common.cancel}
            </Button>
            <Button tone="primary" disabled={busy} onClick={onConfirm}>
              {interpolate(md.confirm, { how })}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
