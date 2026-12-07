import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Callout } from './callout';

afterEach(cleanup);

describe('Callout', () => {
  it('should announce only the err tone', () => {
    const { rerender } = render(<Callout tone="err">Broken</Callout>);
    expect(screen.getByRole('alert')).toHaveTextContent('Broken');
    for (const tone of ['ok', 'wait', 'warn', 'off'] as const) {
      rerender(<Callout tone={tone}>Fine</Callout>);
      expect(screen.queryByRole('alert')).toBeNull();
    }
  });

  it('should render an optional title and body', () => {
    render(
      <Callout tone="warn" title="Careful">
        Read this
      </Callout>,
    );
    expect(screen.getByText('Careful').tagName).toBe('B');
    expect(screen.getByText('Read this')).toHaveClass('callout__body');
  });

  it('should render no body wrapper when there are no children', () => {
    const { container } = render(<Callout tone="off" title="Only a title" />);
    expect(container.querySelector('.callout__body')).toBeNull();
  });

  it('should swap the icon for a spinner while waiting', () => {
    const { container, rerender } = render(<Callout tone="wait">x</Callout>);
    expect(container.querySelector('.callout__spinner')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    rerender(
      <Callout tone="wait" spinner>
        x
      </Callout>,
    );
    expect(container.querySelector('.callout__spinner')).not.toBeNull();
    expect(container.querySelector('svg')).toBeNull();
  });
});
