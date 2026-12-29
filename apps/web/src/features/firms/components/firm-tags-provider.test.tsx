import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { ConnectionChip } from '../../connections';
import { firm } from '../testing/overview';
import { FirmTagsProvider } from './firm-tags-provider';

function open(firms: ReturnType<typeof firm>[]): {
  listFirms: ReturnType<typeof vi.fn>;
  onNavigate: ReturnType<typeof vi.fn>;
} {
  const listFirms = vi.fn().mockResolvedValue(firms);
  const onNavigate = vi.fn();
  renderWithProviders(
    <FirmTagsProvider>
      <ConnectionChip
        connectionId={sampleConnection.id}
        name="Erli Demo"
        channel={{ platformType: 'erli', label: 'Erli' }}
        onNavigate={onNavigate}
      />
    </FirmTagsProvider>,
    {
      sessionAdapter: createAuthenticatedSessionAdapter(),
      apiClient: createMockApiClient({
        firms: { list: listFirms } as never,
        connections: {
          list: vi.fn().mockResolvedValue([{ ...sampleConnection, firmId: 'f1' }]),
        } as never,
      }),
    }
  );
  return { listFirms, onNavigate };
}

describe('FirmTagsProvider', () => {
  afterEach(cleanup);

  it('should name the firm on the chip also when there is only one', async () => {
    open([firm('f1', 'Shop Ltd')]);
    const link = await screen.findByRole('link', { name: 'Shop Ltd, Erli Demo, Erli' });
    expect(link).toHaveClass('connection-chip--firm');
    expect(link.querySelector('.connection-chip__tab')).toHaveTextContent('Shop Ltd');
  });

  it('should name the firm on the chip when there are more', async () => {
    open([firm('f1', 'Shop Ltd'), firm('f2', 'Second')]);
    expect(await screen.findByRole('link', { name: 'Shop Ltd, Erli Demo, Erli' })).toHaveClass(
      'connection-chip--firm'
    );
  });
});
