/**
 * Sync Job Status Badge
 *
 * Renders a semantic status badge for a sync job. Tone is derived from the
 * `(status, outcome)` pair so that succeeded-with-business-failure (issue
 * #400 — Plan B for #391) reads as warning rather than success — operators
 * scanning the list shouldn't see green for jobs whose underlying business
 * operation was rejected terminally.
 *
 * Mapping:
 * - succeeded + outcome=ok → success (green)
 * - succeeded + outcome=business_failure → warning (yellow)
 * - succeeded + outcome=ok with a reason (an order held back, #4776) → neutral
 * - succeeded + outcome=null (legacy / pre-#400 row) → success
 * - queued → info
 * - running → review
 * - dead → error
 *
 * @module apps/web/src/features/sync-jobs/components
 */
import type { ReactElement } from 'react';
import { StatusBadge } from '@openlinker/ui';
import type { StatusBadgeTone } from '@openlinker/ui';
import { getMessages } from '../../../shared/i18n';
import type { JobOutcome, JobOutcomeReason, JobStatus } from '../api/sync-jobs.types';

const BASE_TONE: Record<JobStatus, StatusBadgeTone> = {
  queued: 'info',
  running: 'review',
  succeeded: 'success',
  dead: 'error',
};

interface SyncJobStatusBadgeProps {
  status: string;
  outcome?: JobOutcome | null;
  outcomeReason?: JobOutcomeReason | null;
}

function deriveTone(
  status: string,
  outcome: JobOutcome | null | undefined,
  outcomeReason: JobOutcomeReason | null | undefined,
): StatusBadgeTone {
  if (status === 'succeeded' && outcome === 'business_failure') {
    return 'warning';
  }
  if (status === 'succeeded' && outcome === 'ok' && outcomeReason) {
    return 'neutral';
  }
  return BASE_TONE[status as JobStatus] ?? 'neutral';
}

/**
 * Human label per `outcomeReason` code (#1689) - resolved on the
 * succeeded + business_failure path, and on succeeded + ok for a skip that carries a
 * reason (#4776). An unknown/absent failure code falls back to
 * the generic "business failure" label rather than a raw status word, so a
 * deletion-caused failure reads distinctly from any other business
 * rejection. Typed as an exhaustive Record on purpose: a new code cannot ship
 * without a label in the `sync-jobs` namespace.
 */
function deriveLabel(
  status: string,
  outcome: JobOutcome | null | undefined,
  outcomeReason: JobOutcomeReason | null | undefined,
): string {
  const copy = getMessages('sync-jobs').syncJobStatusBadge;
  if (status === 'succeeded' && outcome === 'business_failure') {
    const reasonLabels: Record<JobOutcomeReason, string> = copy.outcomeReasons;
    return (outcomeReason && reasonLabels[outcomeReason]) ?? copy.businessFailure;
  }
  if (status === 'succeeded' && outcome === 'ok' && outcomeReason) {
    const reasonLabels: Record<JobOutcomeReason, string> = copy.outcomeReasons;
    return reasonLabels[outcomeReason] ?? copy.statuses.succeeded;
  }
  const statusLabels: Record<string, string | undefined> = copy.statuses;
  return statusLabels[status] ?? status;
}

export function SyncJobStatusBadge({
  status,
  outcome = null,
  outcomeReason = null,
}: SyncJobStatusBadgeProps): ReactElement {
  const tone = deriveTone(status, outcome, outcomeReason);
  const label = deriveLabel(status, outcome, outcomeReason);
  return (
    <StatusBadge tone={tone} withDot>
      {label}
    </StatusBadge>
  );
}
