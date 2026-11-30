import type { ReactElement } from 'react';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/test-utils';
import { SearchableSelect } from './searchable-select';

afterEach(cleanup);

function many(n: number): ReactElement[] {
  return Array.from({ length: n }, (_, i) => (
    <option key={i} value={`c${i}`}>{`Shop ${i}`}</option>
  ));
}

describe('SearchableSelect', () => {
  it('renders no search box for a short list', () => {
    renderWithProviders(
      <SearchableSelect aria-label="conn" defaultValue="">
        <option value="">All</option>
        {many(3)}
      </SearchableSelect>
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('filters a long list by label and keeps the empty option', () => {
    renderWithProviders(
      <SearchableSelect aria-label="conn" defaultValue="">
        <option value="">All</option>
        {many(15)}
      </SearchableSelect>
    );
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Shop 14' } });
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['All', 'Shop 14']);
  });
});
