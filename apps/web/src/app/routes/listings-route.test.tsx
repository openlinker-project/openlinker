import { render, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { listingsRoute } from './listings.route';

describe('listings route', () => {
  it('sends /listings/price-changes to the price-change queue (#4619)', async () => {
    // The real path table, with the lazy pages stubbed out.
    const children = listingsRoute.children?.map(({ index, path, element }) =>
      index ? { index, element: null } : { path, element: element ?? null },
    );
    const router = createMemoryRouter([{ path: 'listings', children }], {
      initialEntries: ['/listings/price-changes'],
    });
    render(<RouterProvider router={router} />);

    await waitFor(() => expect(router.state.location.search).toBe('?view=queue'));
    expect(router.state.location.pathname).toBe('/listings');
  });
});
