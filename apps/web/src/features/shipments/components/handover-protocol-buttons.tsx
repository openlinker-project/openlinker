/**
 * Handover protocol buttons (#831)
 *
 * One download button per stored protocol part. Most carriers give one; DHL
 * gives one per label day, so a handover of parcels labelled on two days
 * offers two, each named by its day.
 *
 * @module features/shipments/components
 */
import type { ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { BenchIcon } from '../../bench';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { CourierHandover } from '../api/shipments.types';
import type { useHandoverProtocolDownload } from '../hooks/use-courier-handover';

export interface HandoverProtocolButtonsProps {
  handover: CourierHandover;
  protocol: ReturnType<typeof useHandoverProtocolDownload>;
  tone?: 'primary' | 'secondary';
}

export function HandoverProtocolButtons(props: HandoverProtocolButtonsProps): ReactElement {
  const copy = useMessages('shipments').courierHandover.done;
  const format = useFormat();
  const parts = props.handover.protocols?.length ? props.handover.protocols : [{ part: 0, label: null }];
  return (
    <>
      {parts.map((p) => (
        <Button
          key={p.part}
          tone={props.tone ?? 'secondary'}
          disabled={props.protocol.isDownloading}
          onClick={() => void props.protocol.download(props.handover.id, p.part, p.label)}
        >
          <BenchIcon.Printer size={16} />
          {p.label && parts.length > 1
            ? interpolate(copy.downloadDay, { day: format.date(p.label) })
            : copy.download}
        </Button>
      ))}
    </>
  );
}
