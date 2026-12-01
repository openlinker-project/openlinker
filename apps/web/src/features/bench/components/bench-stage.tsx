/**
 * The stage: one product in the middle, big (#4348)
 *
 * The photo, a free-item or kit chip, the name, attributes, copyable EAN and SKU,
 * the unit tiles or count bar and, past eight lines, the next-up strip. The
 * answer row and the scan line are passed in below it. The line shown is the
 * caller's derived one (first not-full, never stored).
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement, ReactNode } from 'react';

import { formatVariantValues, narrowAttributes } from '../../../shared/lib/variant-attributes';
import { CopyCode } from '../../../shared/ui/copy-code';
import { useMessages } from '../../../shared/i18n';
import type { BenchStationLayout } from '../hooks/use-bench-layout';
import type { BenchParcelLine } from '../api/bench-parcel.types';
import { BenchIcon } from './bench-icons';
import { BenchNextUp } from './bench-next-up';
import { BenchPhoto } from './bench-photo';
import { BenchTiles } from './bench-tiles';

const PHOTO: Record<BenchStationLayout, number> = {
  phone: 112,
  tablet: 200,
  narrow: 248,
  desk: 248,
  wide: 300,
};

export interface BenchStageProps {
  readonly line: BenchParcelLine;
  readonly lines: readonly BenchParcelLine[];
  readonly distinguishingAttributes: ReadonlySet<string>;
  readonly layout: BenchStationLayout;
  readonly pending: number;
  readonly offline: boolean;
  /** A blocker or an event is on screen (#4354): the stage dims and takes no input. */
  readonly blocked?: boolean;
  /** Phone only: the hand-confirm button under the tiles. */
  readonly onConfirm?: () => void;
  /** Under the quantity row, inside the info column (steps, the "cannot find it" link). */
  readonly info?: ReactNode;
  /** Packing steps: a full-width card under the photo row, as in the mockup, not squeezed into the info column. */
  readonly steps?: ReactNode;
  /** The offline and collision banners, at the top of the card as in the mockup. */
  readonly banners?: ReactNode;
  readonly children?: ReactNode;
}

export function BenchStage({
  line,
  lines,
  distinguishingAttributes,
  layout,
  pending,
  offline,
  blocked = false,
  onConfirm,
  info,
  steps,
  banners,
  children,
}: BenchStageProps): ReactElement {
  const copy = useMessages('bench');
  const stage = copy.stage;
  const visible = narrowAttributes(line.attributes, distinguishingAttributes);
  const attributes = visible === null ? null : formatVariantValues(visible);
  const compact = layout === 'phone';
  const kit = line.bundle?.name ?? null;
  return (
    <section
      className={`bench-stage${offline ? ' is-offline' : ''}${blocked ? ' is-blocked' : ''}`}
      aria-label={stage.now}
      data-testid="bench-stage"
    >
      {banners}
      <div className="bench-now">
        <BenchPhoto
          imageUrl={line.imageUrl}
          name={line.name}
          size={PHOTO[layout]}
          className="bench-now__photo"
        />
        <div className="bench-now__info">
          {line.gift === true || kit !== null ? (
            <p className="bench-chips">
              {line.gift === true ? (
                <span className="bench-chip">
                  <BenchIcon.Gift size={14} />
                  {stage.gift}
                </span>
              ) : null}
              {kit === null ? null : (
                <span className="bench-chip">
                  <BenchIcon.Bundle size={14} />
                  {kit}
                </span>
              )}
            </p>
          ) : null}
          <h2 className="bench-now__name">{line.name ?? copy.parcel.lines.unnamed}</h2>
          <p className="bench-now__meta">
            {attributes === null ? null : <span className="bench-now__attr">{attributes}</span>}
            {line.ean === null ? null : <CopyCode text={line.ean} />}
            {line.sku === null ? null : <code className="bench-sku">{line.sku}</code>}
          </p>
          <BenchTiles
            verified={line.verifiedQuantity}
            required={line.requiredQuantity}
            pending={pending}
          />
          {compact && onConfirm !== undefined ? (
            <button
              type="button"
              className="bench-btn bench-btn--quiet bench-confirm"
              onClick={onConfirm}
              disabled={offline}
            >
              <BenchIcon.Check size={16} />
              {stage.confirmHand}
            </button>
          ) : null}
          {info}
        </div>
      </div>
      {steps}
      {lines.length > 8 ? <BenchNextUp lines={lines} currentId={line.workLineId} /> : null}
      {children}
    </section>
  );
}
