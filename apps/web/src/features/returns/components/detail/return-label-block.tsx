/**
 * The buyer's return label (#4624 E5, mockup rma-v2 "Etykieta gotowa").
 *
 * Shown while the parcel is awaited: buy a label the buyer drops at any
 * locker, addressed to the shop's receiving locker; once bought, its number
 * and the PDF. The carrier, the shop's locker and the size are the
 * operator's; the buyer's contact comes from the order.
 *
 * @module apps/web/src/features/returns/components/detail
 */
import { useState, type ReactElement } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Input, SegmentedControl, Select } from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { ApiError } from '../../../../shared/api/api-error';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../../shared/i18n';
import { useToast } from '../../../../shared/ui/toast-provider';
import { useConnectionsQuery } from '../../../connections';
import { shipmentsQueryKeys, useLabelDownload, useOrderShipmentsQuery } from '../../../shipments';

const SIZES = ['small', 'medium', 'large'] as const;
type Size = (typeof SIZES)[number];
const LIVE = new Set(['generated', 'dispatched', 'in_transit', 'delivered']);

export function ReturnLabelBlock({ returnId, orderId, canWrite }: { returnId: string; orderId: string; canWrite: boolean }): ReactElement | null {
  const copy = useMessages('returns').returnLabel;
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const shipments = useOrderShipmentsQuery(orderId);
  const connections = useConnectionsQuery(undefined, { enabled: canWrite });
  const download = useLabelDownload();
  const [open, setOpen] = useState(false);
  const [connectionId, setConnectionId] = useState('');
  const [point, setPoint] = useState('');
  const [size, setSize] = useState<Size>('small');
  const issue = useMutation({
    mutationFn: () => api.returns.issueReturnLabel(returnId, { connectionId, receivingPointId: point.trim(), template: size }),
    onSuccess: async () => {
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: shipmentsQueryKeys.list({ orderId }) });
    },
    onError: (error) => {
      const reason = error instanceof ApiError && typeof error.params.reason === 'string' ? error.params.reason : null;
      showToast({ tone: 'error', description: reason ? (copy.refused[reason as keyof typeof copy.refused] ?? describeApiError(error, 'returns')) : describeApiError(error, 'returns') });
    },
  });

  const label = (shipments.data?.items ?? []).find((s) => s.direction === 'return' && LIVE.has(s.status)) ?? null;
  if (label) {
    return (
      <div className="rv-label-ready">
        <p>
          <b>{copy.readyTitle}</b>{' '}
          {interpolate(copy.ready, { number: label.trackingNumber ?? label.providerShipmentId ?? '', point: label.paczkomatId ?? '' })}
        </p>
        <Button tone="secondary" disabled={download.isDownloading} onClick={() => void download.download(label.id)}>
          {copy.download}
        </Button>
      </div>
    );
  }
  if (!canWrite) return null;
  if (!open) {
    return (
      <Button tone="secondary" onClick={() => setOpen(true)}>
        {copy.create}
      </Button>
    );
  }
  const carriers = (connections.data ?? []).filter((c) => c.enabledCapabilities.includes('ShippingProviderManager'));
  return (
    <div className="rv-label-form">
      <label className="rv-field">
        <span>{copy.carrier}</span>
        <Select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} aria-label={copy.carrier}>
          <option value="">{copy.carrierPick}</option>
          {carriers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="rv-field">
        <span>{copy.point}</span>
        <Input value={point} onChange={(e) => setPoint(e.target.value)} placeholder={copy.pointHint} />
      </label>
      <div className="rv-field">
        <span>{copy.size}</span>
        <SegmentedControl aria-label={copy.size} options={SIZES.map((v) => ({ value: v, label: copy.sizes[v] }))} value={size} onChange={setSize} />
      </div>
      <div className="rv-actions">
        <Button tone="ghost" onClick={() => setOpen(false)}>
          {copy.cancel}
        </Button>
        <Button tone="primary" disabled={!connectionId || !point.trim() || issue.isPending} onClick={() => issue.mutate()}>
          {copy.submit}
        </Button>
      </div>
    </div>
  );
}
