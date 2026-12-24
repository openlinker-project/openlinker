import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/test-utils';
import { LastVisitedPathContext } from '../../shared/lib/last-visited-path';
import { HelpPage } from './help-page';

function renderHelp(route: string, lastVisited: string | null): void {
  renderWithProviders(
    <LastVisitedPathContext.Provider value={lastVisited}>
      <HelpPage />
    </LastVisitedPathContext.Provider>,
    { route },
  );
}

describe('HelpPage', () => {
  it('should put the guides for ?from= first, over the last page visited', async () => {
    renderHelp('/help?from=/promotions', '/inventory/movements');
    const here = await screen.findByTestId('help-group-here');
    expect(within(here).getByTestId('help-card-promotions')).toBeInTheDocument();
    expect(within(here).queryByTestId('help-card-stock')).not.toBeInTheDocument();
  });

  it('should fall back to the last page visited when there is no ?from=', async () => {
    renderHelp('/help', '/inventory/movements');
    const here = await screen.findByTestId('help-group-here');
    expect(within(here).getByTestId('help-card-stock')).toBeInTheDocument();
    expect(within(here).queryByTestId('help-card-promotions')).not.toBeInTheDocument();
  });

  it('should show no "for this page" group when neither is known', async () => {
    renderHelp('/help', null);
    expect(await screen.findByTestId('help-card-promotions')).toBeInTheDocument();
    expect(screen.queryByTestId('help-group-here')).not.toBeInTheDocument();
  });
});
