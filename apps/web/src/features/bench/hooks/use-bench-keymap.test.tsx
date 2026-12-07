/**
 * The bench keymap (#4349)
 *
 * @module apps/web/src/features/bench/hooks
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBenchKeymap, type BenchKeyBindings } from './use-bench-keymap';

function Harness({ bindings, enabled = true }: { bindings: BenchKeyBindings; enabled?: boolean }) {
  useBenchKeymap(bindings, enabled);
  return <input data-testid="field" />;
}

function press(key: string, advance = 0): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  if (advance > 0) vi.advanceTimersByTime(advance);
}

describe('useBenchKeymap (#4349)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should run a single key after the settle gap', () => {
    const c = vi.fn();
    render(<Harness bindings={{ c }} />);

    act(() => {
      press('c', 70);
    });

    expect(c).toHaveBeenCalledTimes(1);
  });

  it('should never run a shortcut for a letter inside a burst', () => {
    const c = vi.fn();
    render(<Harness bindings={{ c }} />);

    act(() => {
      press('5', 10);
      press('c', 10);
      press('9', 100);
    });

    expect(c).not.toHaveBeenCalled();
  });

  it('should run / and Enter at once when they follow a gap', () => {
    const slash = vi.fn();
    const enter = vi.fn();
    render(<Harness bindings={{ '/': slash, Enter: enter }} />);

    act(() => {
      press('/', 200);
      press('Enter', 200);
    });

    expect(slash).toHaveBeenCalledTimes(1);
    expect(enter).toHaveBeenCalledTimes(1);
  });

  it('should ignore keys typed in an input, with modifiers, and when disabled', () => {
    const c = vi.fn();
    const { getByTestId, rerender } = render(<Harness bindings={{ c }} />);

    act(() => {
      getByTestId('field').dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }));
      vi.advanceTimersByTime(200);
    });
    expect(c).not.toHaveBeenCalled();

    rerender(<Harness bindings={{ c }} enabled={false} />);
    act(() => {
      press('c', 200);
    });
    expect(c).not.toHaveBeenCalled();
  });
});
