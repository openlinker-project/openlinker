import { describe, expect, it } from 'vitest';
import type { ConnectionJobHistory, RecentJobSummary } from '../api/connections.types';
import { nextJobHistoryOffset } from './use-connection-job-history-query';

function page(ids: string[], total: number | null): ConnectionJobHistory {
  return {
    items: ids.map((id) => ({ id }) as RecentJobSummary),
    total,
    windowTotal: null,
    errorTotal: null,
    jobTypes: null,
    since: '2026-12-06T00:00:00.000Z',
  };
}

describe('nextJobHistoryOffset', () => {
  it('should stop when every job counted by the total is loaded', () => {
    expect(nextJobHistoryOffset([page(['a', 'b'], 4), page(['c', 'd'], null)])).toBeUndefined();
  });

  it('should ask for the next page while jobs are left', () => {
    expect(nextJobHistoryOffset([page(['a', 'b'], 4)])).toBe(2);
  });

  it('should read one more job per repeated row when new jobs shifted the list', () => {
    // A new job arrived after page 1, so page 2 repeats "b" and the oldest job "d" moved past offset 4.
    expect(nextJobHistoryOffset([page(['a', 'b'], 4), page(['b', 'c'], null)])).toBe(4);
    expect(
      nextJobHistoryOffset([page(['a', 'b'], 4), page(['b', 'c'], null), page(['d'], null)])
    ).toBeUndefined();
  });
});
