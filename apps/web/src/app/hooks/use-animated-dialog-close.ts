/**
 * useAnimatedDialogClose
 *
 * Closes a modal `<dialog>` with an exit animation that works in every
 * browser. Animating the close in CSS alone needs `transition-behavior:
 * allow-discrete` on `overlay`, which Safari and Firefox do not transition, so
 * there the dialog left the top layer at once and simply vanished (#4554).
 * Here the dialog stays open while a `data-closing` attribute lets CSS slide
 * it out, and `close()` runs once the exit is over - which also returns focus
 * to the control that opened it, as the native close does.
 *
 * Escape fires `cancel`, which would close the dialog instantly; `onCancel`
 * routes it through the same animated path. Where the operator prefers
 * reduced motion the dialog closes at once.
 *
 * @module app/hooks
 */
import { useCallback, useEffect, useRef, type RefObject, type SyntheticEvent } from 'react';
import { prefersMotion } from '../../shared/ui/prefers-motion';

export function useAnimatedDialogClose(
  ref: RefObject<HTMLDialogElement | null>,
  durationMs: number
): {
  close: () => void;
  onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void;
} {
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const close = useCallback((): void => {
    const dialog = ref.current;
    if (!dialog?.open || dialog.dataset.closing !== undefined) return;
    if (!prefersMotion()) {
      dialog.close();
      return;
    }
    dialog.dataset.closing = '';
    timer.current = window.setTimeout(() => {
      delete dialog.dataset.closing;
      dialog.close();
    }, durationMs);
  }, [ref, durationMs]);

  const onCancel = useCallback(
    (event: SyntheticEvent<HTMLDialogElement>): void => {
      event.preventDefault();
      close();
    },
    [close]
  );

  return { close, onCancel };
}
