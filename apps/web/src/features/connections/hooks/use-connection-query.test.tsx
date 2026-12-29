import { screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import { useConnectionQuery } from './use-connection-query';

function Probe({ id }: { id: string }): ReactElement {
  return <p>{useConnectionQuery(id).fetchStatus}</p>;
}

describe('useConnectionQuery', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty', ''],
  ])('stays idle instead of throwing when the id is %s (#4619)', (_label, id) => {
    const getById = vi.fn();
    // The type says string; an API response that lacks the field says otherwise.
    renderWithProviders(<Probe id={id as string} />, {
      apiClient: createMockApiClient({ connections: { getById } }),
    });

    expect(screen.getByText('idle')).toBeInTheDocument();
    expect(getById).not.toHaveBeenCalled();
  });
});
