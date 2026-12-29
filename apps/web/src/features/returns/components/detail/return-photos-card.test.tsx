import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import { ReturnPhotosCard } from './return-photos-card';

const copy = getMessages('returns').page2.photos;

afterEach(cleanup);

describe('ReturnPhotosCard (#4624 E7)', () => {
  it('should show the photos taken at receiving, each fetched with the session', async () => {
    const requestBlob = vi.fn().mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    const photos = vi.fn().mockResolvedValue([
      { id: 'p1', returnLineId: 'l1', contentType: 'image/jpeg', createdAt: '2026-12-15T10:00:00Z' },
      { id: 'p2', returnLineId: 'l1', contentType: 'image/jpeg', createdAt: '2026-12-15T10:01:00Z' },
    ]);
    renderWithProviders(<ReturnPhotosCard returnId="r1" />, {
      apiClient: createMockApiClient({ requestBlob, returnReceive: { photos } }),
    });

    expect(await screen.findByRole('heading', { name: copy.title })).toBeInTheDocument();
    await vi.waitFor(() => expect(requestBlob).toHaveBeenCalledWith('/returns/r1/photos/p2'));
  });

  it('should ask for every photo at once, because none of them comes from the shop', async () => {
    const requestBlob = vi.fn(() => new Promise<Blob>(() => undefined));
    const photos = vi.fn().mockResolvedValue(
      ['p1', 'p2', 'p3', 'p4'].map((id) => ({
        id,
        returnLineId: 'l1',
        contentType: 'image/jpeg',
        createdAt: '2026-12-15T10:00:00Z',
      }))
    );
    renderWithProviders(<ReturnPhotosCard returnId="r1" />, {
      apiClient: createMockApiClient({ requestBlob, returnReceive: { photos } }),
    });

    await vi.waitFor(() => expect(requestBlob).toHaveBeenCalledTimes(4));
  });

  it('should render nothing for a return checked without photos', async () => {
    const photos = vi.fn().mockResolvedValue([]);
    const { container } = renderWithProviders(<ReturnPhotosCard returnId="r1" />, {
      apiClient: createMockApiClient({ returnReceive: { photos } }),
    });
    await vi.waitFor(() => expect(photos).toHaveBeenCalled());
    expect(container.querySelector('.rv-photos')).toBeNull();
  });
});
