import { describe, expect, it } from 'vitest';
import { isAtTourStop, resolveTourStop, walkableSteps } from './tour-stop';

const steps = [
  { stepId: 'packing-owner', connectionId: 'c1', importance: 'optional' as const },
  { stepId: 'shipping-routing', connectionId: 'c1', importance: 'optional' as const },
  { stepId: 'release-center-tour', connectionId: null, importance: 'optional' as const, showcase: { itemKey: 'k', stopIndex: 0, stopCount: 1 } },
];

describe('walkableSteps', () => {
  it('should drop setup steps closed to a viewer and keep showcase stops', () => {
    expect(walkableSteps(steps, false).map((s) => s.stepId)).toEqual(['release-center-tour']);
  });

  it('should keep every step for someone who can change settings', () => {
    expect(walkableSteps(steps, true)).toHaveLength(3);
  });
});

describe('a step on a tab of its page', () => {
  const stop = resolveTourStop({
    stepId: 'prestashop-variant-permissions',
    connectionId: 'c1',
    importance: 'required',
  });

  it('should open the page on that tab', () => {
    expect(stop).toMatchObject({ path: '/connections/c1', search: '?tab=actions' });
  });

  it('should be shown only on that tab', () => {
    const at = (search: string): boolean =>
      stop !== null && isAtTourStop(stop, { pathname: '/connections/c1', search });
    expect(at('?tab=actions&from=bell')).toBe(true);
    expect(at('?tab=health')).toBe(false);
    expect(at('')).toBe(false);
  });
});
