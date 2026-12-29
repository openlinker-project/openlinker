import { cleanup, screen } from '@testing-library/react';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { LabelPreview } from './label-preview';

const renderPdf = vi.hoisted(() => vi.fn<(blob: Blob, canvas: HTMLCanvasElement, w: number) => Promise<void>>());
vi.mock('../lib/render-pdf-first-page', () => ({ renderPdfFirstPage: renderPdf }));

const create = vi.fn<(blob: Blob) => string>();
const revoke = vi.fn<(url: string) => void>();

beforeEach(() => {
  renderPdf.mockReset().mockRejectedValue(new Error('no pdf in tests'));
  create.mockReset().mockReturnValue('blob:label-1');
  revoke.mockReset();
  URL.createObjectURL = create;
  URL.revokeObjectURL = revoke;
});
afterEach(cleanup);

const base = { loading: false, error: false, carrier: 'InPost', tracking: '620123' };

describe('LabelPreview', () => {
  it('should show a skeleton in a busy slot while the label is loading', () => {
    renderWithProviders(<LabelPreview {...base} blob={null} loading />);
    expect(screen.getByTestId('label-preview')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Waiting for the label')).toBeInTheDocument();
  });

  it('should render an image label as a picture with carrier and tracking in its alt text', () => {
    renderWithProviders(
      <LabelPreview {...base} blob={new Blob(['x'], { type: 'image/png' })} />,
    );
    expect(screen.getByRole('img', { name: 'Label InPost 620123' })).toHaveAttribute(
      'src',
      'blob:label-1',
    );
  });

  it('should show the carrier PDF sheet with the tracking number for a PDF', () => {
    renderWithProviders(
      <LabelPreview {...base} blob={new Blob(['%PDF'], { type: 'application/pdf' })} />,
    );
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText("The carrier's PDF label")).toBeInTheDocument();
    expect(screen.getByText('620123')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('should draw page 1 of a PDF onto a canvas and hide the sheet once it is drawn', async () => {
    renderPdf.mockResolvedValue(undefined);
    renderWithProviders(
      <LabelPreview {...base} blob={new Blob(['%PDF'], { type: 'application/pdf' })} />,
    );
    const canvas = await screen.findByRole('img', { name: 'Label InPost 620123', hidden: true });
    await waitFor(() => expect(canvas).not.toHaveAttribute('hidden'));
    expect(renderPdf).toHaveBeenCalledTimes(1);
  });

  it('should keep the sheet when the PDF cannot be drawn', async () => {
    renderWithProviders(
      <LabelPreview {...base} blob={new Blob(['%PDF'], { type: 'application/pdf' })} />,
    );
    await waitFor(() => expect(screen.queryByRole('img', { hidden: true })).toBeNull());
    expect(screen.getByText("The carrier's PDF label")).toBeVisible();
  });

  it('should fall back to the sheet when the fetch failed', () => {
    renderWithProviders(<LabelPreview {...base} blob={null} error />);
    expect(screen.getByText("The carrier's PDF label")).toBeInTheDocument();
  });

  it('should revoke the object URL when it unmounts', () => {
    const { unmount } = renderWithProviders(
      <LabelPreview {...base} blob={new Blob(['x'], { type: 'image/png' })} />,
    );
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:label-1');
  });
});
