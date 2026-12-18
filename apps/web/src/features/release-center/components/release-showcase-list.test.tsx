/**
 * ReleaseShowcaseList (#4340)
 *
 * Guides marked `group: 'more'` go under "Other changes", or under the main
 * heading when nothing else is listed, and a guide with `details` in its
 * locale entry gets a "More details" disclosure.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { RELEASE_SHOWCASES } from '../catalog/release-showcases';
import { showcaseItemKey, type ShowcaseInstance } from '../lib/release-notifications';
import { ReleaseShowcaseList } from './release-showcase-list';

vi.mock('./release-center-provider', () => ({
  useReleaseCenterView: (): unknown => ({ state: { enabled: true, cursor: null, user: [], installation: [] } }),
}));
vi.mock('../hooks/use-release-actions', () => ({ useReleaseActions: (): unknown => ({ resetShowcase: vi.fn() }) }));

function instances(...ids: string[]): ShowcaseInstance[] {
  return ids.map((id) => {
    const showcase = RELEASE_SHOWCASES.find((entry) => entry.id === id);
    if (!showcase) throw new Error(`no showcase ${id}`);
    return { showcase, itemKey: showcaseItemKey(id) };
  });
}

describe('ReleaseShowcaseList', () => {
  it('should list the more group under its own heading after the main guides', () => {
    renderWithProviders(
      <ReleaseShowcaseList instances={instances('pack-bench-view', 'order-shipping-tab', 'packing-rules')} />
    );
    const main = screen.getByRole('region', { name: 'Worth a look' });
    const more = screen.getByRole('region', { name: 'Other changes' });
    expect(within(main).getByText("The pack bench's new look")).toBeInTheDocument();
    expect(within(more).getByText('New Shipping and documents tab')).toBeInTheDocument();
    expect(within(more).getByText('Packing rules')).toBeInTheDocument();
    expect(main.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('should give the more group the main heading when there is no main guide', () => {
    renderWithProviders(<ReleaseShowcaseList instances={instances('order-shipping-tab')} />);
    expect(screen.getByRole('region', { name: 'Worth a look' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Other changes' })).not.toBeInTheDocument();
  });

  it('should fold the details of a guide behind More details', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ReleaseShowcaseList instances={instances('order-shipping-tab', 'pack-bench-view')} />);
    const toggles = screen.getAllByText('More details');
    expect(toggles).toHaveLength(1);
    const disclosure = toggles[0].closest('details');
    expect(disclosure).not.toHaveAttribute('open');
    await user.click(toggles[0]);
    expect(disclosure).toHaveAttribute('open');
    expect(
      within(disclosure as HTMLElement).getByText('When a carrier rejects a label, the card lists the fields to fix.')
    ).toBeInTheDocument();
  });
});
