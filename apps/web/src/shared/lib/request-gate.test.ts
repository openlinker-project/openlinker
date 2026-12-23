import { describe, expect, it, vi } from 'vitest';

import { createRequestGate } from './request-gate';

describe('createRequestGate', () => {
  it('should start a queued task when a running one leaves', () => {
    const gate = createRequestGate(1);
    const second = vi.fn();
    const leave = gate.enter(vi.fn());
    gate.enter(second);
    expect(second).not.toHaveBeenCalled();

    leave();

    expect(second).toHaveBeenCalledTimes(1);
  });

  it('should never start a task that left the queue', () => {
    const gate = createRequestGate(1);
    const second = vi.fn();
    const third = vi.fn();
    const leaveFirst = gate.enter(vi.fn());
    const leaveSecond = gate.enter(second);
    gate.enter(third);

    leaveSecond();
    leaveFirst();

    expect(second).not.toHaveBeenCalled();
    expect(third).toHaveBeenCalledTimes(1);
  });

  it('should free one slot only when a task leaves twice', () => {
    const gate = createRequestGate(1);
    const second = vi.fn();
    const third = vi.fn();
    const leave = gate.enter(vi.fn());
    gate.enter(second);
    gate.enter(third);

    leave();
    leave();

    expect(second).toHaveBeenCalledTimes(1);
    expect(third).not.toHaveBeenCalled();
  });
});
