import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/test-utils';
import { useLastVisitedPath } from '../../shared/lib/last-visited-path';
import { LastVisitedPathProvider } from './last-visited-path-provider';

function Probe(): React.ReactElement {
  const last = useLastVisitedPath();
  return (
    <>
      <output data-testid="last">{last ?? 'none'}</output>
      <Link to="/help">Help</Link>
      <Link to="/products">Products</Link>
    </>
  );
}

describe('LastVisitedPathProvider', () => {
  it('should remember the last page and never record the ignored one', async () => {
    renderWithProviders(
      <LastVisitedPathProvider ignore="/help">
        <Probe />
      </LastVisitedPathProvider>,
      { route: '/orders' },
    );
    expect(await screen.findByText('/orders')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'Help' }));
    expect(screen.getByTestId('last')).toHaveTextContent('/orders');

    await userEvent.click(screen.getByRole('link', { name: 'Products' }));
    expect(await screen.findByText('/products')).toBeInTheDocument();
  });
});
