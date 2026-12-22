/**
 * Receive screen - no parcel open (#4624 E3)
 *
 * The scan field, and after a close the line saying what closing did, with the
 * next parcel from the queue. Ported 1:1 from the RMA v2 mockup (`ScanStart`).
 *
 * @module apps/web/src/features/returns/components/receive
 */
import { useState, type ReactElement } from 'react';
import { Button, Input } from '@openlinker/ui';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import { parcelTitle } from '../../lib/receive-parcel';
import { Tick } from './receive-shared';

export interface ClosedParcel {
  displayNumber: string;
  /** Short facts about what closing did, e.g. "+3 szt. na stanie". */
  facts: string[];
  onUndo?: () => void;
}

export function ReceiveScan({
  closed,
  next,
  error,
  pending,
  onScan,
  onPick,
}: {
  closed: ClosedParcel | null;
  next: ReturnReceiveView | null;
  /** A message under the field: no match, or the lookup failed. */
  error: string | null;
  pending: boolean;
  onScan: (code: string) => void;
  onPick: (returnId: string) => void;
}): ReactElement {
  const copy = useMessages('return-receive');
  const plural = usePlural();
  const [code, setCode] = useState('');
  return (
    <>
      {closed && (
        <section className="rv-closed" role="status">
          <span className="rv-closed__tick" aria-hidden="true">
            <Tick />
          </span>
          <p>
            <b>{interpolate(copy.closed.title, { id: closed.displayNumber })}</b>
            <span>{closed.facts.join(', ')}</span>
          </p>
          {closed.onUndo ? (
            <button type="button" className="rv-link rv-link--quiet" onClick={closed.onUndo}>
              {copy.closed.undo}
            </button>
          ) : null}
        </section>
      )}
      <section className="rv-card rv-scan">
        <h2>{copy.scan.title}</h2>
        <p>{copy.scan.hint}</p>
        <form
          className="rv-scan__row"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim() !== '') onScan(code.trim());
          }}
        >
          <Input
            aria-label={copy.scan.label}
            placeholder={copy.scan.placeholder}
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Button tone="secondary" type="submit" disabled={pending}>
            {copy.scan.open}
          </Button>
        </form>
        {error ? (
          <p className="rv-hint" role="alert">
            {error}
          </p>
        ) : null}
        {closed && next && (
          <p className="rv-scan__next">
            <span className="rv-muted">{copy.closed.next}</span>
            <button type="button" className="rv-link" onClick={() => onPick(next.returnId)}>
              <span className="rv-mono">#{next.displayNumber}</span>{' '}
              {parcelTitle(next, copy.switcher, plural)}
            </button>
          </p>
        )}
      </section>
    </>
  );
}
