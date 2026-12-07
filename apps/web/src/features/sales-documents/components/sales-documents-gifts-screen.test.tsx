/**
 * SalesDocumentsGiftsScreen tests (#4437)
 *
 * @module features/sales-documents/components
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { VIEWER } from './sales-documents-screens-test-fixtures';
import { SalesDocumentsGiftsScreen, giftPreviewLines } from './sales-documents-gifts-screen';

const PROVIDERS = [
  {
    connectionId: 'k',
    name: 'KSeF',
    platformType: 'ksef',
    kind: 'invoice' as const,
    acceptsZeroValueLine: true,
  },
  {
    connectionId: 'i',
    name: 'inFakt',
    platformType: 'infakt',
    kind: 'invoice' as const,
    acceptsZeroValueLine: false,
  },
  {
    connectionId: 'e',
    name: 'eparagony',
    platformType: 'eparagony',
    kind: 'fiscal-receipt' as const,
    acceptsZeroValueLine: false,
  },
];

function api(
  options: { pending?: boolean; fail?: boolean; saveSettings?: Mock } = {}
): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    giftDocuments: {
      getSettings: options.pending
        ? vi.fn(() => new Promise<never>(() => undefined))
        : options.fail
          ? vi.fn().mockRejectedValue(new Error('boom'))
          : vi.fn().mockResolvedValue({
              giftDocumentForm: 'technical-cent',
              giftDocumentUnitPrice: null,
              giftDocumentFormSource: 'default',
              updatedAt: null,
            }),
      getProviders: vi.fn().mockResolvedValue({ providers: PROVIDERS }),
      ...(options.saveSettings ? { saveSettings: options.saveSettings } : {}),
    },
  });
}

function render(apiClient = api(), viewer = false): void {
  renderWithProviders(<SalesDocumentsGiftsScreen />, {
    apiClient,
    sessionAdapter: createAuthenticatedSessionAdapter(viewer ? VIEWER : undefined),
  });
}

const radio = (name: RegExp): HTMLInputElement => screen.getByRole('radio', { name });

describe('giftPreviewLines', () => {
  it('should keep the total equal to what was paid for the technical cent', () => {
    const lines = giftPreviewLines('technical-cent', null, false);
    const total = lines.reduce((s, l) => s + l.unitPriceGross * l.quantity, 0);
    expect(Math.round(total * 100)).toBe(20398);
    expect(lines.find((l) => l.key === 'gift')?.unitPriceGross).toBe(0.01);
  });

  it('should drop the gift line when the gift is left out', () => {
    expect(giftPreviewLines('omit', null, false).some((l) => l.key === 'gift')).toBe(false);
  });
});

describe('SalesDocumentsGiftsScreen', () => {
  afterEach(cleanup);

  it('should show a loading state while the settings load', () => {
    render(api({ pending: true }));
    expect(screen.getByText(/Loading the rules/)).toBeTruthy();
  });

  it('should show an error state when the settings fail to load', async () => {
    render(api({ fail: true }));
    expect(await screen.findByText('Sales documents could not be loaded')).toBeTruthy();
  });

  it('should show the five forms with the saved one chosen and no save bar', async () => {
    render();
    await screen.findByText('The gift on the document');
    expect(
      screen.getAllByRole('radio', { name: /line|Left out|Priced in|Shown as/ }).length
    ).toBeGreaterThanOrEqual(5);
    expect(radio(/^0\.01, taken off/).checked).toBe(true);
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.getByText('The total equals what the buyer paid.')).toBeTruthy();
  });

  it('should warn about providers refusing a 0.00 line when shown as 0.00 is chosen', async () => {
    render();
    await screen.findByText('The gift on the document');
    fireEvent.click(radio(/^Shown as 0\.00/));
    expect(screen.getByText('Not every provider accepts a 0.00 line.')).toBeTruthy();
    expect(
      screen.getByText(/KSeF shows it as it gets it\. inFakt does not accept it/)
    ).toBeTruthy();
  });

  it('should take a custom price and update the preview', async () => {
    render();
    await screen.findByText('The gift on the document');
    fireEvent.click(radio(/^Your price/));
    const input = screen.getByRole('textbox', { name: 'Gift price' });
    fireEvent.change(input, { target: { value: '7,50' } });
    const paper = screen.getByRole('region', { name: 'Document preview' });
    expect(within(paper).getByText('7.50')).toBeTruthy();
  });

  it('should show no gift line in the preview when the gift is left out', async () => {
    render();
    await screen.findByText('The gift on the document');
    fireEvent.click(radio(/^Left out/));
    expect(screen.getByText('no line')).toBeTruthy();
  });

  it('should move the winner in the precedence card', async () => {
    render();
    await screen.findByText('Where a gift gets its form');
    fireEvent.click(screen.getByRole('radio', { name: 'The promotion has a form' }));
    const winner = screen.getByText('wins').closest('li') as HTMLElement;
    expect(within(winner).getByText('Promotion')).toBeTruthy();
  });

  it('should undo and save a changed form from the save bar', async () => {
    const saveSettings = vi.fn().mockResolvedValue({
      giftDocumentForm: 'priced-in',
      giftDocumentUnitPrice: null,
      giftDocumentFormSource: 'setting',
      updatedAt: null,
    });
    render(api({ saveSettings }));
    await screen.findByText('The gift on the document');
    fireEvent.click(radio(/^Priced in/));
    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Undo' }));
    expect(radio(/^0\.01, taken off/).checked).toBe(true);
    fireEvent.click(radio(/^Priced in/));
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Unsaved changes' })).getByRole('button', {
        name: 'Save',
      })
    );
    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith('priced-in', undefined));
    expect(await screen.findByText('Gift settings saved.')).toBeTruthy();
  });

  it('should lock the forms and hide the save bar for a read-only role', async () => {
    render(api(), true);
    await screen.findByText('The gift on the document');
    expect((radio(/^Priced in/).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });
});
