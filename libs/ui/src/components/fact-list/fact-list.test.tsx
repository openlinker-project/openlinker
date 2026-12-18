import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FactList } from './fact-list';

afterEach(cleanup);

describe('FactList', () => {
  it('should pair each term with its value', () => {
    render(
      <FactList
        rows={[
          { key: 'c', label: 'Carrier', value: 'InPost' },
          { key: 't', label: 'Tracking', value: '—', muted: true },
        ]}
      />,
    );
    expect(screen.getByText('Carrier').tagName).toBe('DT');
    expect(screen.getByText('InPost').tagName).toBe('DD');
    expect(screen.getByText('—')).toHaveClass('is-muted');
    expect(screen.getByText('InPost')).not.toHaveClass('is-muted');
  });

  it('should drop the top rule when bare', () => {
    const { container } = render(<FactList bare rows={[]} />);
    expect(container.querySelector('dl')).toHaveClass('fact-list--bare');
  });
});
