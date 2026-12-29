/**
 * holdInert
 *
 * Makes an element inert until the returned release is called, counting holders: two overlays
 * stacked over the same page (a drawer, then the guide over it) each hold it, and the page wakes
 * only when the last one lets go. Without the count, closing the top overlay un-inerts the page
 * while the one beneath is still modal.
 *
 * @module shared/lib
 */
const holders = new WeakMap<Element, number>();

export function holdInert(element: Element | null): () => void {
  if (!element) return () => undefined;
  holders.set(element, (holders.get(element) ?? 0) + 1);
  element.setAttribute('inert', '');
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (holders.get(element) ?? 1) - 1;
    if (left > 0) {
      holders.set(element, left);
      return;
    }
    holders.delete(element);
    element.removeAttribute('inert');
  };
}
