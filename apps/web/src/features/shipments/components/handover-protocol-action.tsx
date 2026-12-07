/**
 * Handover Protocol Action
 *
 * A connection-page entry point for the carrier handover protocol: pick a date
 * range, tick the parcels the courier collects, download one protocol. Before
 * this the protocol was reachable only from the result of a bulk label run, so
 * labels bought one at a time had no way to it.
 *
 * Parcels are this connection's shipments with a carrier id that are neither
 * cancelled nor failed; the server builds the PDF (`POST /shipments/bulk/protocol`).
 *
 * @module features/shipments/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../../shared/ui/dialog';
import { FormField } from '../../../shared/ui/form-field';
import { Input } from '../../../shared/ui/input';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useProtocolDownload } from '../hooks/use-protocol-download';
import { useShipmentsQuery } from '../hooks/use-shipments-query';
import { getCarrierDisplayName } from '../lib/carrier-tracking-url';

export interface HandoverProtocolActionProps {
  connectionId: string;
  /** Used in the file name, e.g. "Furgonetka". */
  carrierLabel?: string;
  readOnly?: boolean;
}

const OUT_OF_PROTOCOL = new Set(['cancelled', 'failed', 'draft']);
/** The list endpoint's own maximum page size. */
const PAGE_SIZE = 100;

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function HandoverProtocolAction({ connectionId, carrierLabel, readOnly = false }: HandoverProtocolActionProps): ReactElement {
  const copy = useMessages('shipments').handoverProtocol;
  const [open, setOpen] = useState(false);
  return (
    <div className="action-list__item">
      <div>
        <strong>{copy.title}</strong>
        <p className="muted-text">{copy.description}</p>
      </div>
      <ReadOnlyLock active={readOnly} message={demoReadOnlyActionMessage()}>
        <Button tone="secondary" disabled={readOnly} onClick={() => setOpen(true)}>
          {copy.open}
        </Button>
      </ReadOnlyLock>
      {open ? (
        <HandoverProtocolDialog connectionId={connectionId} carrierLabel={carrierLabel} onClose={() => setOpen(false)} />
      ) : null}
    </div>
  );
}

function HandoverProtocolDialog(props: { connectionId: string; carrierLabel?: string; onClose: () => void }): ReactElement {
  const copy = useMessages('shipments').handoverProtocol;
  const [from, setFrom] = useState(todayLocal);
  const [to, setTo] = useState(todayLocal);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const protocol = useProtocolDownload();
  const query = useShipmentsQuery(
    {
      connectionId: props.connectionId,
      hasProviderShipmentId: true,
      createdFrom: new Date(`${from}T00:00:00`).toISOString(),
      createdTo: new Date(`${to}T23:59:59.999`).toISOString(),
    },
    { limit: PAGE_SIZE, offset: 0 },
  );
  const parcels = useMemo(
    () => (query.data?.items ?? []).filter((s) => !OUT_OF_PROTOCOL.has(s.status)),
    [query.data],
  );
  const selected = parcels.filter((s) => !excluded.has(s.id));
  const toggle = (id: string): void =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !protocol.isDownloading) props.onClose(); }}>
      <DialogContent className="handover-protocol">
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.dialogDescription}</DialogDescription>
        <div className="handover-protocol__range">
          <FormField label={copy.from} name="protocol-from">
            <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </FormField>
          <FormField label={copy.to} name="protocol-to">
            <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </FormField>
        </div>
        {query.isLoading ? (
          <p className="muted-text">{copy.loading}</p>
        ) : query.isError ? (
          <Alert tone="error">{describeApiError(query.error)}</Alert>
        ) : parcels.length === 0 ? (
          <p className="muted-text">{copy.empty}</p>
        ) : (
          <ul className="handover-protocol__list" data-testid="handover-protocol-list">
            {parcels.map((s) => (
              <li key={s.id}>
                <label>
                  <input type="checkbox" checked={!excluded.has(s.id)} onChange={() => toggle(s.id)} />
                  <code>{s.trackingNumber ?? s.providerShipmentId}</code>
                  <span>{getCarrierDisplayName(s.carrier) ?? ''}</span>
                  <span className="muted-text">{new Date(s.createdAt).toLocaleString()}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {query.data && query.data.total > query.data.items.length ? (
          <p className="muted-text">
            {interpolate(copy.truncated, { n: String(query.data.items.length), total: String(query.data.total) })}
          </p>
        ) : null}
        {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
        <div className="handover-protocol__footer">
          <Button tone="secondary" onClick={props.onClose} disabled={protocol.isDownloading}>
            {copy.close}
          </Button>
          <Button
            tone="primary"
            disabled={selected.length === 0 || protocol.isDownloading}
            onClick={() => void protocol.download(selected.map((s) => s.id), props.carrierLabel)}
          >
            {protocol.isDownloading ? copy.downloading : interpolate(copy.download, { n: String(selected.length) })}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
