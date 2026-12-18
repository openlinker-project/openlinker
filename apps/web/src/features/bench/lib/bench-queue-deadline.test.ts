import { describe, expect, it } from 'vitest';

import { compareQueueOrder, describeQueueDeadline } from './bench-queue-deadline';

const NOW = new Date(2026, 10, 30, 14, 2, 0);

function at(day: number, h: number, m: number): string {
  return new Date(2026, 10, day, h, m, 0).toISOString();
}

describe('describeQueueDeadline (#4345)', () => {
  it('should read no deadline as none, sorted last', () => {
    const d = describeQueueDeadline(null, NOW);
    expect(d.tone).toBe('none');
    expect(d.bucket).toBe(4);
    expect(d.sortKey).toBe(Number.POSITIVE_INFINITY);
  });

  it('should read a time within the hour as soon, with the remainder', () => {
    const d = describeQueueDeadline(at(30, 14, 40), NOW);
    expect(d.tone).toBe('soon');
    expect(d.time).toBe('14:40');
    expect(d.relative).toEqual({ kind: 'in', hours: 0, minutes: 38 });
    expect(d.bucket).toBe(1);
  });

  it('should read a later time today as calm and in the later bucket after the handover hour', () => {
    const d = describeQueueDeadline(at(30, 18, 0), NOW);
    expect(d.tone).toBe('calm');
    expect(d.bucket).toBe(2);
    expect(d.relative).toEqual({ kind: 'in', hours: 3, minutes: 58 });
  });

  it('should read a passed time as late, bucket overdue', () => {
    const d = describeQueueDeadline(at(30, 11, 0), NOW);
    expect(d.tone).toBe('late');
    expect(d.bucket).toBe(0);
    expect(d.relative).toEqual({ kind: 'late', hours: 3, minutes: 2 });
  });

  it('should read the next day as tomorrow', () => {
    const d = describeQueueDeadline(at(31, 12, 0), NOW);
    expect(d.relative.kind).toBe('tomorrow');
    expect(d.bucket).toBe(3);
  });
});

describe('compareQueueOrder (#4345)', () => {
  it('should put expedited first, then the nearest deadline, then none', () => {
    const rows = [
      { id: 'none', expeditedAt: null, dispatchByAt: null },
      { id: 'late', expeditedAt: null, dispatchByAt: at(30, 11, 0) },
      { id: 'fast', expeditedAt: '2026-11-30T09:00:00Z', dispatchByAt: at(30, 18, 0) },
      { id: 'soon', expeditedAt: null, dispatchByAt: at(30, 14, 40) },
    ];
    expect([...rows].sort(compareQueueOrder).map((r) => r.id)).toEqual([
      'fast',
      'late',
      'soon',
      'none',
    ]);
  });
});
