import { describe, expect, it } from 'vitest';

import { BENCH_LEAVE_FALLBACK, resolveBenchLeaveTarget } from './bench-leave-target';

describe('resolveBenchLeaveTarget (#4343)', () => {
  it('should return the recorded in-app page when state.from is one', () => {
    expect(resolveBenchLeaveTarget({ from: '/customers?x=1' })).toBe('/customers?x=1');
  });

  it.each([undefined, null, 'x', {}, { from: 3 }, { from: 'https://evil.example' }, { from: '//evil' }, { from: '/bench' }, { from: '/bench?a=1' }])(
    'should fall back to /orders when state is %j',
    (state) => {
      expect(resolveBenchLeaveTarget(state)).toBe(BENCH_LEAVE_FALLBACK);
    }
  );
});
