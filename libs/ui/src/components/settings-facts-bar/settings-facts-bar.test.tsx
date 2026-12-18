import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsFactsBar } from './settings-facts-bar';

afterEach(cleanup);

describe('SettingsFactsBar', () => {
  it('should render each fact as a labelled cell with an optional note', () => {
    render(
      <SettingsFactsBar
        facts={[
          { id: 'a', label: 'Environment', value: 'development' },
          { id: 'b', label: 'Signed in as', value: 'admin', note: 'admin@example.com' },
          { id: 'c', label: 'API base URL', value: 'http://localhost:3000', mono: true, wide: true },
        ]}
      />,
    );

    expect(screen.getByText('Environment')).toBeInTheDocument();
    expect(screen.getByText('admin@example.com')).toBeInTheDocument();
    expect(screen.getByText('http://localhost:3000')).toHaveAttribute('data-mono', 'true');
  });
});
