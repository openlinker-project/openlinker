// SCRATCH - untracked. The returns list in the mockup IS the app's list: the real ReturnsListView, fed the
// same rows the pixel-parity stubs serve (apps/e2e/src/support/rma-list-data.ts), so the two cannot drift.
import { useEffect, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { ReturnsListView } from '../features/returns';
import { route } from './mock-api';
import {
  CHANNELS,
  DISPUTE,
  PRODUCT_IMAGE,
  TAB_COUNTS,
  TODO,
  connection,
  connectionId,
  listPage,
} from '../../../e2e/src/support/rma-list-data';
import type { Go } from './rma-shared';

type ListState = 'list' | 'list-loading' | 'list-empty' | 'list-error' | 'list-selected';

// The state the list's reads answer for; set before the view mounts.
let mode: ListState = 'list';

route('GET', /\/saved-views$/, () => []);
route('GET', /\/connections$/, () => CHANNELS.map(connection));
route('GET', /\/connections\/[^/]+$/, (url) => {
  const hit = CHANNELS.find((c) => connectionId(c) === url.pathname.split('/').at(-1));
  return hit ? connection(hit) : new Response('{}', { status: 404 });
});
route('GET', /\/products\/[^/]+\/images\/0$/, async (url) => {
  const file = PRODUCT_IMAGE[url.pathname.split('/').at(-3) ?? ''];
  return file ? fetch(`products/${file}`) : new Response('', { status: 404 });
});
route('GET', /^\/returns$/, (url) => {
  if (mode === 'list-loading') return new Promise<never>(() => undefined);
  if (mode === 'list-error') return new Response('{"message":"stub"}', { status: 500 });
  if (mode === 'list-empty') return listPage([], { todo: 0, dispute: 1, transit: 6, closed: 214 });
  const tab = url.searchParams.get('tab') ?? 'todo';
  return listPage(tab === 'dispute' ? DISPUTE : tab === 'todo' ? TODO : [], TAB_COUNTS);
});

const SELECTED = ['A-4471-Z1', 'E-2291-Z1'];

export function ReturnsList({ state }: { state: ListState; go: Go }): ReactElement {
  mode = state;
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.resetQueries({ queryKey: ['returns'] });
  }, [queryClient, state]);
  useEffect(() => {
    if (state !== 'list-selected') return;
    // Tick the two rows the parity state ticks, once the rows are on screen.
    const timer = window.setInterval(() => {
      // One click per tick: a click re-renders the rows, so a box found before it is stale.
      const boxes = SELECTED.map((n) =>
        document.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="Zaznacz ${n}"]`)
      );
      if (!boxes.every(Boolean)) return;
      const next = boxes.find((b) => !b!.checked);
      if (next) next.click();
      else window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [state]);
  return <ReturnsListView key={state} canWrite />;
}
