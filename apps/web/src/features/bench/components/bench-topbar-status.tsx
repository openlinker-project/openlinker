/**
 * The bench's live status in the shared topbar (#4342)
 *
 * Passed into `ShellTopbar`'s `beforeProfile` slot: the connectivity readout and
 * the install-wide packed-today count. Both are reads of facts the bench
 * already holds - the reachability instance the parcel pane reports into, and
 * `/bench/metrics` - never a second opinion.
 *
 * Staff see the install-wide count; a packer sees none here until the per-packer
 * "yours today" figure exists (#4372). Never the install-wide number: it is a
 * fact about other people's work.
 *
 * @module apps/web/src/features/bench/components
 */
import { useState, type ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { useBenchMetricsQuery } from '../hooks/use-bench-activity-query';
import { interpolate } from '../../../shared/i18n';
import {
  getBenchSoundMode,
  playScanSound,
  setBenchSoundMode,
  type BenchSoundMode,
} from '../lib/bench-scan-sound';
import { BenchConnectivityIndicator } from './bench-connectivity-indicator';
import { BenchIcon } from './bench-icons';

export interface BenchTopbarStatusProps {
  /** Staff (operator/admin) get the install-wide count; a packer does not. */
  readonly staff: boolean;
}

/**
 * The sound switch in the bar (#4355). Silencing the bench never silences the
 * screen: every refusal still renders. Cycles all, errors only, off.
 */
function BenchSoundButton(): ReactElement {
  const copy = useMessages('bench').stage.sound;
  const [mode, setMode] = useState<BenchSoundMode>(getBenchSoundMode);
  const label = copy[mode];
  return (
    <button
      type="button"
      className={`bench-icon-btn${mode === 'off' ? ' is-off' : ''}`}
      aria-label={interpolate(copy.aria, { mode: label })}
      onClick={() => {
        const next: BenchSoundMode = mode === 'all' ? 'errors' : mode === 'errors' ? 'off' : 'all';
        setBenchSoundMode(next);
        setMode(next);
        // Switching it ON is heard, so the packer knows it works.
        if (next === 'all') playScanSound('confirm');
      }}
    >
      <BenchIcon.Volume size={18} />
      <small>{label}</small>
    </button>
  );
}

export function BenchTopbarStatus({ staff }: BenchTopbarStatusProps): ReactElement {
  const copy = useMessages('bench').connectivity;
  const metrics = useBenchMetricsQuery({ enabled: true });

  return (
    <>
      <BenchConnectivityIndicator />
      {!staff && metrics.data !== undefined ? (
        <span className="bench-topbar-count" data-testid="bench-topbar-count-mine" title={copy.packedTodayMineDetail}>
          {copy.packedTodayMine} <b>{metrics.data.packedTodayByViewer ?? 0}</b>
        </span>
      ) : null}
      {staff && metrics.data !== undefined ? (
        <span
          className="bench-topbar-count"
          data-testid="bench-topbar-count"
          title={copy.packedTodayEveryoneDetail}
        >
          {copy.packedTodayEveryone} <b>{metrics.data.packedToday}</b>
        </span>
      ) : null}
      <BenchSoundButton />
    </>
  );
}
