/**
 * EditOfferDrawer Tests
 *
 * @module apps/web/src/features/listings/components
 */
import { screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  findToastTitle,
  renderWithProviders,
} from '../../../test/test-utils';
import { EditOfferDrawer } from './edit-offer-drawer';
import { ApiError } from '../../../shared/api/api-error';
import { getMessages } from '../../../shared/i18n';
import type { OfferMapping } from '../api/listings.types';

// These tests cover the AI surfaces as they render once the assistant launches;
// the withheld default has its own cases (#4549).
beforeEach(() => {
  vi.stubEnv('VITE_OL_AI_UI_ENABLED', 'true');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const mockMapping: OfferMapping = {
  id: 'row-1',
  entityType: 'Offer',
  internalId: 'ol_offer_abc123',
  externalId: 'allegro-offer-999',
  platformType: 'allegro',
  connectionId: 'conn-1',
  context: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function renderDrawer(
  isOpen: boolean,
  overrides: Parameters<typeof createMockApiClient>[0] = {},
  onClose = vi.fn(),
  mapping: OfferMapping = mockMapping,
) {
  const mockApi = createMockApiClient(overrides);
  renderWithProviders(
    <EditOfferDrawer isOpen={isOpen} onClose={onClose} mapping={mapping} />,
    // Authenticated (admin) session — `SuggestionDialog`'s "Suggest with AI"
    // trigger is gated on the `ai:suggest` permission via `useWriteAccess`
    // (#1668), so the AI-suggest tests below need a permitted session.
    { apiClient: mockApi, sessionAdapter: createAuthenticatedSessionAdapter() },
  );
  return { mockApi, onClose };
}

describe('EditOfferDrawer', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('should not render when closed', () => {
    renderDrawer(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should render title, price, and description fields when open', async () => {
    renderDrawer(true);
    expect(screen.getByRole('dialog', { name: 'Edit offer' })).toBeInTheDocument();
    expect(screen.getByLabelText(/title/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/price/i)).toBeInTheDocument();
    // Awaited, not synchronous: since ADR-046 the description editor is composed
    // from the destination's fetched contract, so it mounts after that read
    // resolves rather than on the first tick.
    expect(await screen.findByLabelText(/description/i)).toBeInTheDocument();
  });

  it('should disable save button when form is pristine', () => {
    renderDrawer(true);
    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).toBeDisabled();
  });

  it('should enable save button when a field is dirty', () => {
    renderDrawer(true);
    const titleInput = screen.getByLabelText(/title/i);
    fireEvent.change(titleInput, { target: { value: 'New title' } });
    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).not.toBeDisabled();
  });

  it('should show validation error when title exceeds 75 characters', async () => {
    renderDrawer(true);
    const titleInput = screen.getByLabelText(/title/i);
    fireEvent.change(titleInput, { target: { value: 'A'.repeat(76) } });
    const saveButton = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(saveButton);
    expect((await screen.findAllByText(/75 characters/i)).length).toBeGreaterThan(0);
  });

  it('should only include dirty fields in the API request payload', async () => {
    const updateOfferFields = vi.fn().mockResolvedValue({ jobId: 'job-1' });
    renderDrawer(true, { listings: { updateOfferFields } });

    const titleInput = screen.getByLabelText(/title/i);
    fireEvent.change(titleInput, { target: { value: 'Updated title' } });

    const saveButton = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(updateOfferFields).toHaveBeenCalledWith(
        'conn-1',
        'ol_offer_abc123',
        expect.not.objectContaining({ price: expect.anything() }),
      );
      expect(updateOfferFields).toHaveBeenCalledWith(
        'conn-1',
        'ol_offer_abc123',
        expect.objectContaining({ title: 'Updated title' }),
      );
    });
  });

  it('should show success toast and close drawer on successful submit', async () => {
    const onClose = vi.fn();
    const updateOfferFields = vi.fn().mockResolvedValue({ jobId: 'job-42' });
    const mockApi = createMockApiClient({ listings: { updateOfferFields } });
    renderWithProviders(
      <EditOfferDrawer isOpen={true} onClose={onClose} mapping={mockMapping} />,
      { apiClient: mockApi },
    );

    const titleInput = screen.getByLabelText(/title/i);
    fireEvent.change(titleInput, { target: { value: 'My new title' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(await findToastTitle(/update dispatched/i)).toBeInTheDocument();
  });

  it('should show inline error and not close drawer on API failure', async () => {
    const onClose = vi.fn();
    const updateOfferFields = vi.fn().mockRejectedValue(
      new ApiError('Allegro API error', 404, { code: 'MARKETPLACE_OFFER_NOT_FOUND' }),
    );
    const mockApi = createMockApiClient({ listings: { updateOfferFields } });
    renderWithProviders(
      <EditOfferDrawer isOpen={true} onClose={onClose} mapping={mockMapping} />,
      { apiClient: mockApi },
    );

    const titleInput = screen.getByLabelText(/title/i);
    fireEvent.change(titleInput, { target: { value: 'My title' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(/update failed/i)).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').codes.MARKETPLACE_OFFER_NOT_FOUND)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('destination byte cap (ADR-046)', () => {
    const NARROW_FORMAT = {
      shape: 'html' as const,
      allowedTags: ['p', 'b'],
      allowedAttributes: {},
      contentModel: null,
      rewrites: [],
      requiresBlockOpener: true,
      selfClosingVoids: false,
      maxBytes: 40,
      declared: true,
      resolvedVia: 'OfferManager' as const,
    };

    it('should block Save and explain when the description exceeds the destination cap', async () => {
      // The counter under the editor only informs. An update is dispatched as a
      // job, so without this gate the operator learns about the cap from a
      // platform reject long after the drawer closed.
      const suggest = vi.fn().mockResolvedValue({
        suggestion: `<p>${'x'.repeat(200)}</p>`,
        requestId: 'req-1',
        templateKey: 'offer.description.suggest',
        templateVersion: 1,
        templateChannel: 'allegro',
        modelUsed: 'fake',
        latencyMs: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      });
      renderDrawer(
        true,
        {
          content: { suggest },
          listings: { getDescriptionFormat: vi.fn().mockResolvedValue(NARROW_FORMAT) },
        },
        undefined,
        { ...mockMapping, linkedProductId: 'ol_product_xyz789' },
      );

      await waitFor(() =>
        expect(screen.getByRole('button', { name: /suggest with ai/i })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole('button', { name: /suggest with ai/i }));
      fireEvent.click(await screen.findByRole('button', { name: /^generate$/i }));
      fireEvent.click(await screen.findByRole('button', { name: /apply to editor/i }));

      // Dirty (so the pristine gate is not what is blocking) AND over cap.
      expect(await screen.findByText(/longer than the destination accepts/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
    });

    it('should leave Save available when the description fits the destination cap', async () => {
      const suggest = vi.fn().mockResolvedValue({
        suggestion: 'Short copy',
        requestId: 'req-1',
        templateKey: 'offer.description.suggest',
        templateVersion: 1,
        templateChannel: 'allegro',
        modelUsed: 'fake',
        latencyMs: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      });
      renderDrawer(
        true,
        {
          content: { suggest },
          listings: { getDescriptionFormat: vi.fn().mockResolvedValue(NARROW_FORMAT) },
        },
        undefined,
        { ...mockMapping, linkedProductId: 'ol_product_xyz789' },
      );

      await waitFor(() =>
        expect(screen.getByRole('button', { name: /suggest with ai/i })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole('button', { name: /suggest with ai/i }));
      fireEvent.click(await screen.findByRole('button', { name: /^generate$/i }));
      fireEvent.click(await screen.findByRole('button', { name: /apply to editor/i }));

      await waitFor(() =>
        expect(screen.getByRole('button', { name: /save changes/i })).not.toBeDisabled(),
      );
      expect(screen.queryByText(/longer than the destination accepts/i)).not.toBeInTheDocument();
    });
  });

  describe('AI suggest (#485)', () => {
    it('should not show the Suggest button while the AI UI is withheld (#4549)', async () => {
      vi.stubEnv('VITE_OL_AI_UI_ENABLED', '');
      renderDrawer(true, {}, undefined, { ...mockMapping, linkedProductId: 'ol_product_xyz789' });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByRole('button', { name: /suggest with ai/i })).not.toBeInTheDocument();
    });

    it('should not show the link-a-variant hint while the AI UI is withheld (#4549)', () => {
      vi.stubEnv('VITE_OL_AI_UI_ENABLED', '');
      renderDrawer(true, {}, undefined, { ...mockMapping, linkedProductId: null });
      expect(screen.queryByText(/link this offer to a product variant/i)).not.toBeInTheDocument();
    });

    it('should render the Suggest button when linkedProductId and platformType resolve to a channel', async () => {
      const mappingWithLink: OfferMapping = {
        ...mockMapping,
        linkedProductId: 'ol_product_xyz789',
      };
      renderDrawer(true, {}, undefined, mappingWithLink);
      // The trigger is gated via `useWriteAccess('ai:suggest', …)` (#1668),
      // which renders nothing until the session hydrates from anonymous to
      // the authenticated admin adapter — await it rather than asserting
      // synchronously.
      expect(
        await screen.findByRole('button', { name: /suggest with ai/i }),
      ).toBeInTheDocument();
    });

    it('should show a hint instead of the Suggest button when no variant is linked', () => {
      const mappingWithoutLink: OfferMapping = { ...mockMapping, linkedProductId: null };
      renderDrawer(true, {}, undefined, mappingWithoutLink);
      expect(
        screen.queryByRole('button', { name: /suggest with ai/i }),
      ).not.toBeInTheDocument();
      expect(screen.getByText(/link this offer to a product variant/i)).toBeInTheDocument();
    });

    it('should populate description and mark form dirty when applying a suggestion (#485)', async () => {
      const suggest = vi.fn().mockResolvedValue({
        suggestion: 'Generated copy',
        requestId: 'req-1',
        templateKey: 'offer.description.suggest',
        templateVersion: 1,
        templateChannel: 'allegro',
        modelUsed: 'fake',
        latencyMs: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      });
      const mappingWithLink: OfferMapping = {
        ...mockMapping,
        linkedProductId: 'ol_product_xyz789',
      };
      renderDrawer(true, { content: { suggest } }, undefined, mappingWithLink);

      // Save is disabled while pristine.
      expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

      // Session hydration is async — the trigger renders locked until the
      // authenticated (admin) session resolves.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /suggest with ai/i })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole('button', { name: /suggest with ai/i }));
      fireEvent.click(await screen.findByRole('button', { name: /^generate$/i }));

      const applyButton = await screen.findByRole('button', { name: /apply to editor/i });
      fireEvent.click(applyButton);

      await waitFor(() => {
        // ADR-046: the field is a contenteditable rich-text surface, so there is
        // no form value to assert - the suggestion lands as the editor's content.
        expect(screen.getByRole('textbox', { name: /offer description/i })).toHaveTextContent(
          'Generated copy',
        );
      });
      // Apply must mark the form dirty so Save activates.
      expect(screen.getByRole('button', { name: /save changes/i })).not.toBeDisabled();
    });

    it('should show the offer-scope warning copy inside the suggestion dialog (#485)', async () => {
      const mappingWithLink: OfferMapping = {
        ...mockMapping,
        linkedProductId: 'ol_product_xyz789',
      };
      renderDrawer(true, {}, undefined, mappingWithLink);

      // Session hydration is async — the trigger renders locked until the
      // authenticated (admin) session resolves.
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /suggest with ai/i })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole('button', { name: /suggest with ai/i }));

      expect(await screen.findByText(/this offer only/i)).toBeInTheDocument();
      expect(
        screen.getByText(/does not update the product master/i),
      ).toBeInTheDocument();
    });
  });
});
