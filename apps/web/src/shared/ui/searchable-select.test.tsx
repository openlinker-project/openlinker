import type { ReactElement } from 'react';
import { useForm } from 'react-hook-form';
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

  it('keeps an uncontrolled pick when the query does not match it', () => {
    renderWithProviders(
      <SearchableSelect aria-label="conn" defaultValue="">
        <option value="">All</option>
        {many(15)}
      </SearchableSelect>
    );
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'conn' });
    fireEvent.change(select, { target: { value: 'c3' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Shop 14' } });

    expect(select.value).toBe('c3');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['All', 'Shop 3', 'Shop 14']);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(select.value).toBe('c3');
  });

  it('keeps the screen and a react-hook-form register value in step while searching', () => {
    let read = (): string => '';
    function Form(): ReactElement {
      const form = useForm<{ conn: string }>({ defaultValues: { conn: '' } });
      read = (): string => form.getValues('conn');
      return (
        <SearchableSelect aria-label="conn" {...form.register('conn')}>
          <option value="">Select a connection</option>
          {many(15)}
        </SearchableSelect>
      );
    }
    renderWithProviders(<Form />);
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'conn' });
    fireEvent.change(select, { target: { value: 'c7' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Shop 12' } });

    expect(read()).toBe('c7');
    expect(select.value).toBe('c7');
  });
});
