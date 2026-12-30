import { render, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { listingsRoute } from './listings.route';

/** The real path table and loaders, with the pages themselves stubbed out. */
function open(url: string): ReturnType<typeof createMemoryRouter> {
  const children = listingsRoute.children?.map(
    ({ index, path, loader }) => ({ index, path, loader, element: null }) as RouteObject
  );
  const router = createMemoryRouter([{ path: 'listings', children }], { initialEntries: [url] });
  render(<RouterProvider router={router} />);
  return router;
}

describe('listings route', () => {
  it('should open price changes under their own address', async () => {
    const router = open('/listings/price-changes?dir=up');
    await waitFor(() => expect(router.state.initialized).toBe(true));
    expect(router.state.matches.at(-1)?.route.path).toBe('price-changes');
    expect(router.state.location.search).toBe('?dir=up');
  });

  it('should send an old ?view=queue link to price changes with its filters', async () => {
    const router = open('/listings?view=queue&queueConn=dest-1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/listings/price-changes'));
    expect(router.state.location.search).toBe('?queueConn=dest-1');
  });

  it('should not leave an empty query when the old link carried nothing else', async () => {
    const router = open('/listings?view=queue');
    await waitFor(() => expect(router.state.location.pathname).toBe('/listings/price-changes'));
    expect(router.createHref(router.state.location)).toBe('/listings/price-changes');
  });

  it('should leave the listings page alone', async () => {
    const router = open('/listings?tab=draft');
    await waitFor(() => expect(router.state.initialized).toBe(true));
    expect(router.state.location.pathname).toBe('/listings');
  });
});
