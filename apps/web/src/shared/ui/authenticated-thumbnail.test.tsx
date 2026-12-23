import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/api-error';
import { AuthenticatedThumbnail } from './authenticated-thumbnail';

const notReady = (): ApiError =>
  new ApiError('not ready', 503, { code: 'PRODUCT_IMAGE_NOT_READY' });

beforeEach(() => {
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn().mockReturnValue('blob:thumb'),
    revokeObjectURL: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AuthenticatedThumbnail', () => {
  it('should render the placeholder initial while the picture is loading', () => {
    render(
      <AuthenticatedThumbnail
        src="/products/variants/v1/images/0"
        name="Biały"
        fetchImage={() => new Promise<Blob>(() => undefined)}
        testId="thumb"
      />
    );
    expect(screen.getByTestId('thumb').querySelector('img')).toBeNull();
    expect(screen.getByText('B')).toBeInTheDocument();
  });

  it('should render the fetched picture when the fetch succeeds', async () => {
    const fetchImage = vi.fn().mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    render(
      <AuthenticatedThumbnail
        src="/products/variants/v1/images/0"
        name="Biały"
        fetchImage={fetchImage}
        testId="thumb"
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId('thumb').querySelector('img')).toHaveAttribute('src', 'blob:thumb');
    });
    expect(fetchImage).toHaveBeenCalledWith('/products/variants/v1/images/0');
  });

  it('should fall back to the placeholder when the fetch fails', async () => {
    const fetchImage = vi.fn().mockRejectedValue(new Error('404'));
    render(
      <AuthenticatedThumbnail
        src="/products/variants/v1/images/0"
        name="Granat"
        fetchImage={fetchImage}
        testId="thumb"
      />
    );
    await waitFor(() => {
      expect(fetchImage).toHaveBeenCalled();
    });
    expect(screen.getByTestId('thumb').querySelector('img')).toBeNull();
    expect(screen.getByText('G')).toBeInTheDocument();
  });

  it('should ask again when the picture is not fetched from the shop yet', async () => {
    vi.useFakeTimers();
    try {
      const fetchImage = vi
        .fn()
        .mockRejectedValueOnce(notReady())
        .mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
      render(<AuthenticatedThumbnail src="/p/1" name="x" fetchImage={fetchImage} testId="thumb" />);
      await act(() => vi.advanceTimersByTimeAsync(1_999));
      expect(fetchImage).toHaveBeenCalledTimes(1);

      await act(() => vi.advanceTimersByTimeAsync(1));

      expect(fetchImage).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('thumb').querySelector('img')).toHaveAttribute('src', 'blob:thumb');
    } finally {
      vi.useRealTimers();
    }
  });

  it('should not ask again after the picture left the screen', async () => {
    vi.useFakeTimers();
    try {
      const fetchImage = vi.fn().mockRejectedValue(notReady());
      const { unmount } = render(
        <AuthenticatedThumbnail src="/p/1" name="x" fetchImage={fetchImage} />
      );
      await act(() => vi.advanceTimersByTimeAsync(0));
      unmount();

      await vi.advanceTimersByTimeAsync(60_000);

      expect(fetchImage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should ask for at most three pictures at a time', () => {
    const fetchImage = vi.fn(() => new Promise<Blob>(() => undefined));
    render(
      <>
        {[1, 2, 3, 4, 5].map((n) => (
          <AuthenticatedThumbnail key={n} src={`/p/${n}`} name="x" fetchImage={fetchImage} />
        ))}
      </>
    );

    expect(fetchImage).toHaveBeenCalledTimes(3);
  });

  it('should ask for the next picture when one was answered', async () => {
    const fetchImage = vi.fn((path: string) =>
      path === '/p/1' ? Promise.resolve(new Blob(['x'])) : new Promise<Blob>(() => undefined)
    );
    render(
      <>
        {[1, 2, 3, 4].map((n) => (
          <AuthenticatedThumbnail key={n} src={`/p/${n}`} name="x" fetchImage={fetchImage} />
        ))}
      </>
    );

    await waitFor(() => {
      expect(fetchImage).toHaveBeenCalledWith('/p/4');
    });
  });

  it('should ask for the next picture when one left the screen', () => {
    const fetchImage = vi.fn(() => new Promise<Blob>(() => undefined));
    const thumbnails = (numbers: number[]): ReactElement => (
      <>
        {numbers.map((n) => (
          <AuthenticatedThumbnail key={n} src={`/p/${n}`} name="x" fetchImage={fetchImage} />
        ))}
      </>
    );
    const { rerender } = render(thumbnails([1, 2, 3, 4]));
    expect(fetchImage).not.toHaveBeenCalledWith('/p/4');

    rerender(thumbnails([2, 3, 4]));

    expect(fetchImage).toHaveBeenCalledWith('/p/4');
  });

  it('should not ask again when a 503 is not about a picture that must wait', async () => {
    vi.useFakeTimers();
    try {
      const fetchImage = vi.fn().mockRejectedValue(new ApiError('down', 503, {}));
      render(<AuthenticatedThumbnail src="/p/1" name="x" fetchImage={fetchImage} />);

      await act(() => vi.advanceTimersByTimeAsync(60_000));

      expect(fetchImage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should render the placeholder without fetching when there is no picture', () => {
    const fetchImage = vi.fn();
    render(<AuthenticatedThumbnail src={null} name="Szałwia" fetchImage={fetchImage} />);
    expect(fetchImage).not.toHaveBeenCalled();
    expect(screen.getByText('S')).toBeInTheDocument();
  });

  it('should dim the thumbnail when asked to', () => {
    render(
      <AuthenticatedThumbnail src={null} name="x" fetchImage={vi.fn()} dimmed testId="thumb" />
    );
    expect(screen.getByTestId('thumb')).toHaveClass('product-thumbnail--dimmed');
  });
});
