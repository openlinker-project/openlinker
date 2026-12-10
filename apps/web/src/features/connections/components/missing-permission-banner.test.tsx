import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { getMessages } from '../../../shared/i18n';
import { MissingPermissionBanner } from './missing-permission-banner';

describe('MissingPermissionBanner', () => {
  afterEach(cleanup);
  const copy = (): ReturnType<typeof getMessages<'connections'>>['connectionDetailPage']['missingPermissionBanner'] =>
    getMessages('connections').connectionDetailPage.missingPermissionBanner;

  it('should name the refused area and open the check when a permission is missing', () => {
    const onCheck = vi.fn();
    renderWithProviders(
      <MissingPermissionBanner missing={{ label: 'Offers', code: 'offers:read' }} platformName="Allegro" onCheck={onCheck} />,
    );
    expect(screen.getByTestId('missing-permission-banner')).toHaveTextContent('Offers');
    fireEvent.click(screen.getByRole('button', { name: copy().check }));
    expect(onCheck).toHaveBeenCalledTimes(1);
  });

  it('should render nothing when no permission is missing', () => {
    renderWithProviders(<MissingPermissionBanner missing={null} platformName="Allegro" onCheck={vi.fn()} />);
    expect(screen.queryByTestId('missing-permission-banner')).toBeNull();
  });
});
