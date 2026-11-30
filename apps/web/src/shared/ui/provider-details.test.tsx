import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ProviderDetails } from './provider-details';

afterEach(cleanup);

describe('ProviderDetails', () => {
  it('should be closed by default and show the summary and the source tag', () => {
    const { container } = render(
      <ProviderDetails summary="Details from InPost" sourceTag="from the plugin">
        body
      </ProviderDetails>,
    );
    expect(container.querySelector('details')).not.toHaveAttribute('open');
    expect(screen.getByText('Details from InPost')).toBeInTheDocument();
    expect(screen.getByText('from the plugin')).toHaveClass('provider-details__from');
  });

  it('should open when asked', () => {
    const { container } = render(
      <ProviderDetails summary="s" sourceTag="t" open>
        body
      </ProviderDetails>,
    );
    expect(container.querySelector('details')).toHaveAttribute('open');
  });
});
