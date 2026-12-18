/**
 * useModal (#4437)
 *
 * What a sales-documents dialog or drawer owes the page behind it: the app goes inert, focus moves
 * to the element `focusSelector` names and returns where it came from on close, Tab stays inside,
 * and Escape closes unless the help guide (or a nested confirm) owns it.
 *
 * @module features/sales-documents/lib
 */
import { useEffect, useRef, type RefObject } from 'react';
import { holdInert } from '../../../shared/lib/hold-inert';

export function useModal(
  box: RefObject<HTMLElement | null>,
  focusSelector: string,
  onEscape: () => void,
  escapeOwnedElsewhere: () => boolean = (): boolean => false
): void {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const ownedRef = useRef(escapeOwnedElsewhere);
  ownedRef.current = escapeOwnedElsewhere;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const release = holdInert(document.getElementById('root'));
    box.current?.querySelector<HTMLElement>(focusSelector)?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !document.body.classList.contains('pm-guide-open') && !ownedRef.current()) {
        escapeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !box.current) return;
      const focusables = [
        ...box.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,[href]'),
      ].filter((el) => !el.closest('[inert]'));
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      release();
      prev?.focus();
    };
  }, [box, focusSelector]);
}
