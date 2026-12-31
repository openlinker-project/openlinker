import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { ConnectionChip } from '../../connections';
import { salesSpace } from '../testing/overview';
import { SalesSpaceTagsProvider } from './sales-space-tags-provider';

function open(salesSpaces: ReturnType<typeof salesSpace>[]): {
  listSalesSpaces: ReturnType<typeof vi.fn>;
  onNavigate: ReturnType<typeof vi.fn>;
} {
  const listSalesSpaces = vi.fn().mockResolvedValue(salesSpaces);
  const onNavigate = vi.fn();
  renderWithProviders(
    <SalesSpaceTagsProvider>
      <ConnectionChip
        connectionId={sampleConnection.id}
        name="Erli Demo"
        channel={{ platformType: 'erli', label: 'Erli' }}
        onNavigate={onNavigate}
      />
    </SalesSpaceTagsProvider>,
    {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({
        salesSpaces: { list: listSalesSpaces } as never,
        connections: {
          list: vi.fn().mockResolvedValue([{ ...sampleConnection, salesSpaceId: 'f1' }]),
        } as never,
      }),
    }
  );
  return { listSalesSpaces, onNavigate };
}

describe('SalesSpaceTagsProvider', () => {
  afterEach(cleanup);

  it('should name the sales space on the chip also when there is only one', async () => {
    open([salesSpace('f1', 'Shop Ltd')]);
    const link = await screen.findByRole('link', { name: 'Shop Ltd, Erli Demo, Erli' });
    expect(link).toHaveClass('connection-chip--sales-space');
    expect(link.querySelector('.connection-chip__tab')).toHaveTextContent('Shop Ltd');
  });

  it('should name the sales space on the chip when there are more', async () => {
    open([salesSpace('f1', 'Shop Ltd'), salesSpace('f2', 'Second')]);
    expect(await screen.findByRole('link', { name: 'Shop Ltd, Erli Demo, Erli' })).toHaveClass(
      'connection-chip--sales-space'
    );
  });
});
