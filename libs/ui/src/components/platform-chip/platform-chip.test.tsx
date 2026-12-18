import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PlatformChip } from './platform-chip';

afterEach(cleanup);

describe('PlatformChip', () => {
  it('should show the connection name and carry the platform as the hue key', () => {
    render(<PlatformChip platform="inpost" name="InPost ShipX" />);
    const chip = screen.getByText('InPost ShipX').closest('.connection-chip');
    expect(chip).toHaveAttribute('data-channel', 'inpost');
    expect(chip).toHaveClass('connection-chip--static');
  });

  it('should put the platform label in the tooltip when it has one', () => {
    render(<PlatformChip platform="inpost" name="InPost ShipX" platformLabel="InPost" />);
    expect(screen.getByTitle('InPost ShipX - InPost')).toBeInTheDocument();
  });

  it('should draw no hue key for an unknown platform', () => {
    render(<PlatformChip platform={null} name="Shop" />);
    expect(screen.getByText('Shop').closest('.connection-chip')).not.toHaveAttribute('data-channel');
  });
});
