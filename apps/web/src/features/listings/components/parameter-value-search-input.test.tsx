/**
 * ParameterValueSearchInput tests (#4616)
 */
import { useState, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';

import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { CategoryParameter } from '../api/listings.types';
import { ParameterValueSearchInput } from './parameter-value-search-input';

const PRODUCER: CategoryParameter = {
  id: '600',
  name: 'Producent',
  type: 'string',
  required: true,
  valueSearch: true,
  restrictions: {},
  section: 'product',
};

function Harness({ initial = '' }: { initial?: string }): ReactElement {
  const [value, setValue] = useState(initial);
  return (
    <ParameterValueSearchInput
      connectionId="conn-1"
      categoryId="21-20"
      parameter={PRODUCER}
      value={value}
      onChange={setValue}
      onBlur={() => undefined}
    />
  );
}

function apiWith(values: { id: string; value: string }[]) {
  const search = vi.fn().mockResolvedValue({ values });
  return {
    search,
    apiClient: createMockApiClient({ listings: { searchCategoryParameterValues: search } }),
  };
}

describe('ParameterValueSearchInput', () => {
  it('should suggest values from the list and store the picked label', async () => {
    const { search, apiClient } = apiWith([{ id: 'AAADSZ', value: 'Bosch' }]);
    renderWithProviders(<Harness />, { apiClient });

    const input = screen.getByRole('combobox', { name: 'Producent' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'bos' } });

    const option = await screen.findByRole('option', { name: 'Bosch' });
    expect(search).toHaveBeenCalledWith('conn-1', '21-20', '600', 'bos');
    fireEvent.mouseDown(option);

    expect(input).toHaveValue('Bosch');
  });

  it('should say a typed name is not on the list', async () => {
    const { apiClient } = apiWith([]);
    renderWithProviders(<Harness initial="XyzNieistniejacy" />, { apiClient });

    expect(await screen.findByText(/is not on the Producent list/)).toBeInTheDocument();
  });

  it('should say nothing more once the value is an entry of the list', async () => {
    const { apiClient } = apiWith([{ id: 'AAADSZ', value: 'Bosch' }]);
    renderWithProviders(<Harness initial="bosch" />, { apiClient });

    await waitFor(() => {
      expect(screen.queryByText(/Searching the list/)).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/is not on the/)).not.toBeInTheDocument();
  });

  it('should not search before two characters', async () => {
    const { search, apiClient } = apiWith([]);
    renderWithProviders(<Harness initial="b" />, { apiClient });

    expect(await screen.findByText(/at least 2 characters/)).toBeInTheDocument();
    expect(search).not.toHaveBeenCalled();
  });

  it('should report a failed search without claiming the value is missing', async () => {
    const search = vi.fn().mockRejectedValue(new Error('502'));
    const apiClient = createMockApiClient({ listings: { searchCategoryParameterValues: search } });
    renderWithProviders(<Harness initial="Bosch" />, { apiClient });

    expect(await screen.findByText(/Could not search the list/)).toBeInTheDocument();
    expect(screen.queryByText(/is not on the/)).not.toBeInTheDocument();
  });
});
