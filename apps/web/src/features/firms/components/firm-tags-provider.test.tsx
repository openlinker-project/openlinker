import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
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

  it('should leave the chip as it was when there is one firm', async () => {
    const { listFirms, onNavigate } = open([firm('f1', 'Shop Ltd')]);
    await waitFor(() => expect(listFirms).toHaveBeenCalled());
    const link = await screen.findByRole('link', { name: 'Erli Demo, Erli' });
    expect(link).not.toHaveClass('connection-chip--firm');
    expect(link.querySelector('.connection-chip__tab')).toBeNull();
    // On a phone the first tap follows the link.
    fireEvent.pointerDown(link, { pointerType: 'touch' });
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('should name the firm on the chip when there are more', async () => {
    open([firm('f1', 'Shop Ltd'), firm('f2', 'Second')]);
    expect(await screen.findByRole('link', { name: 'Shop Ltd, Erli Demo, Erli' })).toHaveClass(
      'connection-chip--firm'
    );
  });
});
