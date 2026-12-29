import { act, renderHook } from '@testing-library/react';
import type { SyntheticEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAnimatedDialogClose } from './use-animated-dialog-close';

function mockMotion(allowed: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('no-preference') ? allowed : !allowed,
        media: query,
      }) as MediaQueryList
  );
}

function setup(): {
  dialog: HTMLDialogElement;
  close: () => void;
  onCancel: (e: SyntheticEvent<HTMLDialogElement>) => void;
  unmount: () => void;
} {
  const dialog = document.createElement('dialog');
  document.body.append(dialog);
  dialog.showModal();
  const ref = { current: dialog };
  const { result, unmount } = renderHook(() => useAnimatedDialogClose(ref, 200));
  return { dialog, close: result.current.close, onCancel: result.current.onCancel, unmount };
}

describe('useAnimatedDialogClose', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('should mark the dialog closing and close it after the duration when motion is allowed', () => {
    mockMotion(true);
    const { dialog, close } = setup();

    act(() => close());
    expect(dialog.open).toBe(true);
    expect(dialog.dataset.closing).toBe('');

    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(dialog.open).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(dialog.open).toBe(false);
    expect(dialog.dataset.closing).toBeUndefined();
  });

  it('should run the animated close and prevent the instant close when Escape fires cancel', () => {
    mockMotion(true);
    const { dialog, onCancel } = setup();
    const preventDefault = vi.fn();

    act(() => onCancel({ preventDefault } as unknown as SyntheticEvent<HTMLDialogElement>));
    expect(preventDefault).toHaveBeenCalled();
    expect(dialog.dataset.closing).toBe('');

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(dialog.open).toBe(false);
  });

  it('should close at once when the operator prefers reduced motion', () => {
    mockMotion(false);
    const { dialog, close } = setup();

    act(() => close());
    expect(dialog.open).toBe(false);
    expect(dialog.dataset.closing).toBeUndefined();
  });

  it('should ignore a second close while the first is running', () => {
    mockMotion(true);
    const { dialog, close } = setup();
    const closeSpy = vi.spyOn(dialog, 'close');

    act(() => close());
    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => close());
    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('should not close the dialog after unmount', () => {
    mockMotion(true);
    const { dialog, close, unmount } = setup();
    const closeSpy = vi.spyOn(dialog, 'close');

    act(() => close());
    unmount();
    vi.advanceTimersByTime(200);

    expect(closeSpy).not.toHaveBeenCalled();
  });
});
