/**
 * "Cannot find the product?" (#4353)
 *
 * A link under the product that turns a missing item into a named office task.
 * Under the `hold` rule it stops the parcel; under `report` it tells the office
 * and the packer keeps packing. Both go through a confirm that says exactly what
 * will happen. Disabled when the parcel is stopped or the bench is offline.
 *
 * @module apps/web/src/features/bench/components
 */
import { useState, type ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { BenchConfirm } from './bench-confirm';
import { BenchIcon } from './bench-icons';
import { describeBenchParcel } from '../lib/bench-parcel-label';
import type { BenchShelfRule } from '../lib/bench-shelf-rule';

export interface BenchNotFoundProps {
  readonly rule: BenchShelfRule;
  readonly orderReference: string;
  readonly buyerName?: string | null;
  readonly productName: string;
  readonly verified: number;
  readonly total: number;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onConfirm: () => void;
}

export function BenchNotFound({
  rule,
  orderReference,
  buyerName = null,
  productName,
  verified,
  total,
  disabled,
  busy,
  onConfirm,
}: BenchNotFoundProps): ReactElement {
  const copy = useMessages('bench').stage.notFound;
  const parcelRefCopy = useMessages('bench').parcelRef;
  const [open, setOpen] = useState(false);
  const dialog = rule === 'hold' ? copy.hold : copy.report;
  return (
    <>
      <button
        type="button"
        className="bench-link bench-notfound"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
        }}
      >
        <BenchIcon.Alert size={14} />
        {copy.link[rule]}
      </button>
      <BenchConfirm
        open={open}
        onOpenChange={setOpen}
        title={interpolate(dialog.title, {
          parcel: describeBenchParcel(parcelRefCopy, orderReference, buyerName, { object: true }),
        })}
        description={interpolate(dialog.missing, { product: productName })}
        points={[
          dialog.p1,
          rule === 'hold' ? interpolate(copy.hold.p2, { n: verified, total }) : copy.report.p2,
          rule === 'hold' ? copy.hold.p3 : copy.report.p3,
        ]}
        confirmLabel={dialog.confirm}
        cancelLabel={dialog.cancel}
        tone={rule === 'hold' ? 'danger' : 'default'}
        isConfirming={busy}
        onConfirm={() => {
          setOpen(false);
          onConfirm();
        }}
      />
    </>
  );
}
