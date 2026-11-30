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
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog';
import { BenchIcon } from './bench-icons';
import type { BenchShelfRule } from '../lib/bench-shelf-rule';

export interface BenchNotFoundProps {
  readonly rule: BenchShelfRule;
  readonly orderReference: string;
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
  productName,
  verified,
  total,
  disabled,
  busy,
  onConfirm,
}: BenchNotFoundProps): ReactElement {
  const copy = useMessages('bench').stage.notFound;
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
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={interpolate(dialog.title, { ref: orderReference })}
        description={interpolate(dialog.missing, { product: productName })}
        body={
          <ul className="bench-points">
            <li>{dialog.p1}</li>
            <li>
              {rule === 'hold'
                ? interpolate(copy.hold.p2, { n: verified, total })
                : copy.report.p2}
            </li>
            {rule === 'hold' ? <li>{copy.hold.p3}</li> : null}
          </ul>
        }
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
