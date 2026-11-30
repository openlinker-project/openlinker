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
import { isBenchAudioMuted, playScanSound, setBenchAudioMuted } from '../lib/bench-scan-sound';
import { BenchConnectivityIndicator } from './bench-connectivity-indicator';
import { BenchIcon } from './bench-icons';

export interface BenchTopbarStatusProps {
  /** Staff (operator/admin) get the install-wide count; a packer does not. */
  readonly staff: boolean;
}

/**
 * The sound switch in the bar (#4355). Silencing the bench never silences the
 * screen: every refusal still renders. Two modes today (all / off); "errors
 * only" arrives with the settings sheet (#4359).
 */
function BenchSoundButton(): ReactElement {
  const copy = useMessages('bench').stage.sound;
  const [muted, setMuted] = useState(isBenchAudioMuted);
  const mode = muted ? copy.off : copy.all;
  return (
    <button
      type="button"
      className={`bench-icon-btn${muted ? ' is-off' : ''}`}
      aria-label={interpolate(copy.aria, { mode })}
      onClick={() => {
        const next = !muted;
        setBenchAudioMuted(next);
        setMuted(next);
        // Switching it ON is heard, so the packer knows it works.
        if (!next) playScanSound('confirm');
      }}
    >
      <BenchIcon.Volume size={18} />
      <small>{mode}</small>
    </button>
  );
}

export function BenchTopbarStatus({ staff }: BenchTopbarStatusProps): ReactElement {
  const copy = useMessages('bench').connectivity;
  const metrics = useBenchMetricsQuery({ enabled: staff });

  return (
    <>
      <BenchConnectivityIndicator />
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
