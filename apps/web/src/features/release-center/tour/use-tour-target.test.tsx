/**
 * useTourTarget (#4154)
 *
 * The router navigates after a step changes, so the first match can be the
 * previous screen's node. The hook must drop it once it is detached and pick
 * up the next screen's element, instead of leaving a ring on nothing.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren, ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findTourTarget, useTourTarget } from './use-tour-target';

function wrapper({ children }: PropsWithChildren): ReactElement {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function mount(label: string): HTMLElement {
  const element = document.createElement('div');
  element.setAttribute('data-tour', 'label-master');
  element.textContent = label;
  document.body.appendChild(element);
  return element;
}

describe('useTourTarget', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('should report the element when it is already on the page', async () => {
    const element = mount('first');
    const { result } = renderHook(() => useTourTarget('label-master', true, 0), { wrapper });
    await waitFor(() => expect(result.current).toEqual({ state: 'found', element }));
  });

  it('should find the next screen element when the first match is detached', async () => {
    const stale = mount('stale');
    const { result } = renderHook(() => useTourTarget('label-master', true, 0), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('found'));

    let fresh: HTMLElement | undefined;
    act(() => {
      stale.remove();
      fresh = mount('fresh');
    });

    await waitFor(() => expect(result.current).toEqual({ state: 'found', element: fresh }));
  });

  it('should go back to waiting when the matched element disappears for good', async () => {
    const stale = mount('stale');
    const { result } = renderHook(() => useTourTarget('label-master', true, 0), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('found'));

    act(() => {
      stale.remove();
    });

    await waitFor(() => expect(result.current.state).toBe('waiting'));
  });

  it('should pick the first match that is on screen', () => {
    const box = (width: number): DOMRect => ({ width, height: width, top: 0, left: 0, right: width, bottom: width, x: 0, y: 0, toJSON: () => ({}) });
    // Give the page a layout so a zero-sized element reads as hidden.
    const page = vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(box(800));
    const hidden = mount('desk column');
    const shown = mount('phone button');
    vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(box(0));
    vi.spyOn(shown, 'getBoundingClientRect').mockReturnValue(box(40));
    expect(findTourTarget('label-master')).toBe(shown);
    page.mockRestore();
  });

  it('should never report the previous step element as found for the next step', async () => {
    mount('first step');
    const seen: { step: number; state: string }[] = [];
    const { rerender } = renderHook(
      ({ target, step }: { target: string; step: number }) => {
        const result = useTourTarget(target, true, step);
        seen.push({ step, state: result.state });
        return result;
      },
      { wrapper, initialProps: { target: 'label-master', step: 0 } }
    );
    await waitFor(() => expect(seen.at(-1)).toEqual({ step: 0, state: 'found' }));
    rerender({ target: 'not-on-this-page', step: 1 });
    expect(seen.filter((entry) => entry.step === 1).map((entry) => entry.state)).not.toContain('found');
  });
});
