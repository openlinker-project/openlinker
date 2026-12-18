import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { AllegroSetupForm } from './AllegroSetupForm';
import { getMessages } from '../../../shared/i18n';

// Allegro tests use an empty connection list so no ProductMaster auto-select
// fires — auto-selecting the default sampleConnection (id="conn_1") would make
// the UUID validator on masterCatalogConnectionId trip the Next button on
// step 3.
function defaultApiClient(
  overrides: Parameters<typeof createMockApiClient>[0] = {}
): ReturnType<typeof createMockApiClient> {
  return createMockApiClient({
    ...overrides,
    connections: {
      list: vi.fn().mockResolvedValue([]),
      ...overrides.connections,
    },
  });
}

function fillCredentialsStep(
  container: HTMLElement,
  overrides: { name?: string; clientId?: string; clientSecret?: string } = {}
): void {
  const {
    name = 'Allegro sandbox',
    clientId = 'test-client-id',
    clientSecret = 'test-secret',
  } = overrides;
  const scope = within(container);

  fireEvent.change(scope.getByLabelText(/connection name/i), { target: { value: name } });
  fireEvent.change(scope.getByLabelText(/client id/i), { target: { value: clientId } });
  fireEvent.change(scope.getByLabelText(/client secret/i), { target: { value: clientSecret } });
}

async function advanceOneStep(container: HTMLElement, expectedStepLabel: string): Promise<void> {
  fireEvent.click(within(container).getByRole('button', { name: 'Next' }));
  await within(container).findByText(expectedStepLabel, {
    selector: '[aria-current="step"] .setup-stepper__label',
  });
}

const SHIPPING_DEFAULT = {
  name: 'Shipping',
  rate: 'goods',
  freeDelivery: 'omit',
  rateFormat: 'plain',
};

describe('AllegroSetupForm', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  afterEach(cleanup);

  it('renders the "Before you start" info callout on step 1', () => {
    const { container } = renderWithProviders(<AllegroSetupForm />, {
      apiClient: defaultApiClient(),
    });
    const scope = within(container);

    expect(scope.getByText(/before you start/i)).toBeInTheDocument();
    expect(scope.getByRole('link', { name: /allegro developer portal/i })).toHaveAttribute(
      'href',
      'https://developer.allegro.pl/'
    );
    // Redirect URI is rendered inside an inline .mono-text span; simplest
    // cross-node substring assertion is on container.textContent.
    expect(container.textContent).toContain('/integrations/allegro/connect/callback');
  });

  it('renders the credentials step fields first', () => {
    const { container } = renderWithProviders(<AllegroSetupForm />, {
      apiClient: defaultApiClient(),
    });
    const scope = within(container);

    expect(scope.getByLabelText(/connection name/i)).toBeInTheDocument();
    expect(scope.getByLabelText(/client id/i)).toBeInTheDocument();
    expect(scope.getByLabelText(/client secret/i)).toBeInTheDocument();
    // Environment belongs to step 2, not the first step
    expect(scope.queryByLabelText(/environment/i)).toBeNull();
  });

  it('advances through every step and reveals the environment and catalog inputs', async () => {
    const { container } = renderWithProviders(<AllegroSetupForm />, {
      apiClient: defaultApiClient(),
    });
    fillCredentialsStep(container);

    await advanceOneStep(container, 'Environment');
    expect(within(container).getByLabelText(/environment/i)).toBeInTheDocument();

    // An installation with no catalogue connection is the marketplace-only case
    // (#4281): the step opens on "None" and the picker is not offered.
    await advanceOneStep(container, 'Product catalogue');
    expect(within(container).getByRole('radio', { name: /^No catalog/ })).toBeChecked();
    expect(within(container).queryByLabelText(/product catalogue connection/i)).toBeNull();

    await advanceOneStep(container, 'Sales documents');
    expect(
      within(container).getByText('How should delivery appear on receipts and invoices?')
    ).toBeInTheDocument();

    await advanceOneStep(container, 'Order history');
    await advanceOneStep(container, 'Review & connect');
    expect(
      within(container).getByRole('button', { name: /connect with allegro/i })
    ).toBeInTheDocument();
  });

  it('disables submit button while mutation is pending', async () => {
    const apiClient = defaultApiClient({
      allegro: { startOAuth: vi.fn().mockReturnValue(new Promise(() => {})) },
    });
    const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });

    fillCredentialsStep(container);
    await advanceOneStep(container, 'Environment');
    await advanceOneStep(container, 'Product catalogue');
    await advanceOneStep(container, 'Sales documents');
    await advanceOneStep(container, 'Order history');
    await advanceOneStep(container, 'Review & connect');
    fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

    expect(await within(container).findByRole('button', { name: /connecting/i })).toBeDisabled();
  });

  it('shows API error when mutation fails', async () => {
    const apiClient = defaultApiClient({
      allegro: { startOAuth: vi.fn().mockRejectedValue(new Error('Invalid client credentials')) },
    });
    const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });

    fillCredentialsStep(container);
    await advanceOneStep(container, 'Environment');
    await advanceOneStep(container, 'Product catalogue');
    await advanceOneStep(container, 'Sales documents');
    await advanceOneStep(container, 'Order history');
    await advanceOneStep(container, 'Review & connect');
    fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

    expect(await screen.findByText(getMessages('errors').status.other)).toBeInTheDocument();
  });

  it('calls startOAuth with correct input on valid submission', async () => {
    const startOAuth = vi.fn().mockResolvedValue({
      authorizationUrl: 'https://allegro.pl/auth',
      state: 'abc123',
    });
    const apiClient = defaultApiClient({ allegro: { startOAuth } });
    vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: vi.fn() });

    const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });
    fillCredentialsStep(container);
    await advanceOneStep(container, 'Environment');
    await advanceOneStep(container, 'Product catalogue');
    await advanceOneStep(container, 'Sales documents');
    await advanceOneStep(container, 'Order history');
    await advanceOneStep(container, 'Review & connect');
    fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

    await waitFor(() => {
      expect(startOAuth).toHaveBeenCalledWith({
        clientId: 'test-client-id',
        clientSecret: 'test-secret',
        redirectUri: 'http://localhost:5173/integrations/allegro/connect/callback',
        environment: 'sandbox',
        connectionName: 'Allegro sandbox',
        catalogueMode: 'none',
        deliveryOnDocuments: { countries: {}, default: SHIPPING_DEFAULT },
      });
    });
  });

  describe('product catalogue step (#4281)', () => {
    const CATALOGUE_ID = '123e4567-e89b-42d3-a456-426614174000';
    const withMaster = (): ReturnType<typeof createMockApiClient> =>
      createMockApiClient({
        connections: {
          list: vi.fn().mockResolvedValue([{ ...sampleConnection, id: CATALOGUE_ID }]),
        },
      });

    it('starts on Linked with the picker when a catalogue connection exists', async () => {
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: withMaster(),
      });
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');

      expect(within(container).getByRole('radio', { name: /^Linked to a catalog/ })).toBeChecked();
      expect(
        await within(container).findByLabelText(/product catalogue connection/i)
      ).toBeInTheDocument();
    });

    it('does not preselect None over an explicit Linked choice', async () => {
      const startOAuth = vi.fn().mockResolvedValue({ authorizationUrl: 'https://allegro.pl/auth', state: 's' });
      vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: vi.fn() });
      const apiClient = createMockApiClient({
        allegro: { startOAuth },
        connections: { list: vi.fn().mockResolvedValue([]) },
      });
      const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');
      fireEvent.click(within(container).getByRole('radio', { name: /^Linked to a catalog/ }));
      await advanceOneStep(container, 'Sales documents');
      await advanceOneStep(container, 'Order history');
      await advanceOneStep(container, 'Review & connect');
      fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

      await waitFor(() => expect(startOAuth).toHaveBeenCalledTimes(1));
      expect(startOAuth.mock.calls[0][0]).not.toHaveProperty('catalogueMode');
    });

    it('hides the barcode-linking explanation while None is selected', async () => {
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: defaultApiClient(),
      });
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');

      expect(within(container).queryByText('Link the product catalogue')).toBeNull();
      fireEvent.click(within(container).getByRole('radio', { name: /^Linked to a catalog/ }));
      expect(await within(container).findByText('Link the product catalogue')).toBeInTheDocument();
    });

    it('shows the choice on the review step', async () => {
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: defaultApiClient(),
      });
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');
      await advanceOneStep(container, 'Sales documents');
      await advanceOneStep(container, 'Order history');
      await advanceOneStep(container, 'Review & connect');

      expect(container.textContent).toContain('No catalog (marketplace only)');
    });
  });

  describe('sales documents step', () => {
    const PL_SUGGESTION = {
      country: 'PL',
      defaultName: 'Koszt dostawy',
      nameSuggestions: ['Koszt dostawy'],
      rateMode: 'goods' as const,
      omitFreeDelivery: true,
      sources: [{ term: 'Source', text: 'Why' }],
      sourceLabel: 'Source',
      sourceUrl: 'https://example.com',
      disclaimer: 'Not legal advice.',
    };

    type StartOAuth = NonNullable<
      NonNullable<Parameters<typeof createMockApiClient>[0]>['allegro']
    >['startOAuth'];

    function suggestionsClient(startOAuth: StartOAuth): ReturnType<typeof createMockApiClient> {
      return defaultApiClient({
        allegro: { startOAuth },
        deliveryOnDocuments: {
          getSuggestions: vi.fn().mockResolvedValue({ suggestions: [PL_SUGGESTION] }),
        },
      });
    }

    async function reachSalesDocuments(container: HTMLElement): Promise<void> {
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');
      await advanceOneStep(container, 'Sales documents');
    }

    const started = { authorizationUrl: 'https://allegro.pl/auth', state: 's' };

    it('sends the suggested config built from the suggestions endpoint', async () => {
      const startOAuth = vi.fn().mockResolvedValue(started);
      vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: vi.fn() });
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: suggestionsClient(startOAuth),
      });

      await reachSalesDocuments(container);
      expect(
        await within(container).findByText(/Orders to Poland say “Koszt dostawy”/)
      ).toBeInTheDocument();
      expect(within(container).getByText('Receipt for an order from Poland')).toBeInTheDocument();
      await advanceOneStep(container, 'Order history');
      await advanceOneStep(container, 'Review & connect');
      fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

      await waitFor(() => {
        expect(startOAuth).toHaveBeenCalledWith(
          expect.objectContaining({
            deliveryOnDocuments: {
              countries: {
                PL: {
                  name: 'Koszt dostawy',
                  rate: 'goods',
                  freeDelivery: 'omit',
                  rateFormat: 'plain',
                },
              },
              default: SHIPPING_DEFAULT,
            },
          })
        );
      });
    });

    it('reveals the rules table for "Set it up myself" and sends its rows', async () => {
      const startOAuth = vi.fn().mockResolvedValue(started);
      vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: vi.fn() });
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: suggestionsClient(startOAuth),
      });

      await reachSalesDocuments(container);
      await within(container).findByText(/Orders to Poland say/);
      fireEvent.click(within(container).getByLabelText(/Set it up myself/));

      expect(
        await within(container).findByRole('button', { name: '+ Add a country' })
      ).toBeInTheDocument();
      expect(within(container).getByRole('table')).toHaveTextContent('All other countries');
      expect(
        container.querySelector('aside[aria-label="Setup summary"]')
      ).toHaveTextContent('Delivery on documents');

      await advanceOneStep(container, 'Order history');
      await advanceOneStep(container, 'Review & connect');
      fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));
      await waitFor(() => {
        expect(startOAuth).toHaveBeenCalledWith(
          expect.objectContaining({
            deliveryOnDocuments: expect.objectContaining({ default: SHIPPING_DEFAULT }),
          })
        );
      });
    });

    it('skips the step and sends no delivery config when re-authenticating', async () => {
      const startOAuth = vi.fn().mockResolvedValue(started);
      vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: vi.fn() });
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: suggestionsClient(startOAuth),
        route: '/?reauth=123e4567-e89b-12d3-a456-426614174000',
      });

      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');
      await advanceOneStep(container, 'Review & connect');
      fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

      await waitFor(() => {
        expect(startOAuth).toHaveBeenCalledTimes(1);
      });
      expect(startOAuth.mock.calls[0][0]).not.toHaveProperty('deliveryOnDocuments');
    });
  });

  it('renders the back-to-connections link inside the wizard card', () => {
    const { container } = renderWithProviders(<AllegroSetupForm />, {
      apiClient: defaultApiClient(),
    });
    const backLink = within(container).getByRole('link', { name: 'Connections' });
    expect(backLink).toHaveAttribute('href', '/connections/new');
    expect(backLink).toHaveClass('back-link', 'wizard-card__back');
  });

  it('live-updates the summary panel from form input', () => {
    const { container } = renderWithProviders(<AllegroSetupForm />, {
      apiClient: defaultApiClient(),
    });
    const summary = container.querySelector('aside[aria-label="Setup summary"]');
    expect(summary).not.toBeNull();
    fireEvent.change(within(container).getByLabelText(/connection name/i), {
      target: { value: 'Staging Allegro' },
    });
    expect(summary).toHaveTextContent('Staging Allegro');
  });

  it('redirects to authorizationUrl on success', async () => {
    const assignMock = vi.fn();
    vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: assignMock });
    const apiClient = defaultApiClient({
      allegro: {
        startOAuth: vi.fn().mockResolvedValue({
          authorizationUrl: 'https://allegro.pl/auth?state=y',
          state: 'y',
        }),
      },
    });

    const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });
    fillCredentialsStep(container);
    await advanceOneStep(container, 'Environment');
    await advanceOneStep(container, 'Product catalogue');
    await advanceOneStep(container, 'Sales documents');
    await advanceOneStep(container, 'Order history');
    await advanceOneStep(container, 'Review & connect');
    fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith('https://allegro.pl/auth?state=y');
    });
  });

  describe('leave-page guard (#4576)', () => {
    function dispatchBeforeUnload(): Event {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    }

    it('should block leaving the page when the form is dirty and no redirect is in progress', () => {
      const { container } = renderWithProviders(<AllegroSetupForm />, {
        apiClient: defaultApiClient(),
      });
      fillCredentialsStep(container);

      expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
    });

    it('should not block the redirect to Allegro when startOAuth succeeds', async () => {
      // A browser fires `beforeunload` inside `assign()`, before React renders again.
      let unloadDuringAssign: Event | undefined;
      const assignMock = vi.fn(() => {
        unloadDuringAssign = dispatchBeforeUnload();
      });
      vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: assignMock });
      const apiClient = defaultApiClient({
        allegro: {
          startOAuth: vi.fn().mockResolvedValue({
            authorizationUrl: 'https://allegro.pl/auth?state=z',
            state: 'z',
          }),
        },
      });

      const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');
      await advanceOneStep(container, 'Sales documents');
      await advanceOneStep(container, 'Order history');
      await advanceOneStep(container, 'Review & connect');
      fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));

      await waitFor(() => {
        expect(assignMock).toHaveBeenCalledWith('https://allegro.pl/auth?state=z');
      });
      expect(unloadDuringAssign?.defaultPrevented).toBe(false);
    });

    it('should guard again when the page is restored from the back/forward cache', async () => {
      const assignMock = vi.fn();
      vi.stubGlobal('location', { origin: 'http://localhost:5173', assign: assignMock });
      const apiClient = defaultApiClient({
        allegro: {
          startOAuth: vi.fn().mockResolvedValue({
            authorizationUrl: 'https://allegro.pl/auth?state=b',
            state: 'b',
          }),
        },
      });

      const { container } = renderWithProviders(<AllegroSetupForm />, { apiClient });
      fillCredentialsStep(container);
      await advanceOneStep(container, 'Environment');
      await advanceOneStep(container, 'Product catalogue');
      await advanceOneStep(container, 'Sales documents');
      await advanceOneStep(container, 'Order history');
      await advanceOneStep(container, 'Review & connect');
      fireEvent.click(within(container).getByRole('button', { name: /connect with allegro/i }));
      await waitFor(() => {
        expect(assignMock).toHaveBeenCalledWith('https://allegro.pl/auth?state=b');
      });

      // The test environment's PageTransitionEvent ignores the `persisted` init
      // field (it reads undefined), so set it on a plain event instead.
      const restored = new Event('pageshow');
      Object.defineProperty(restored, 'persisted', { value: true });
      window.dispatchEvent(restored);

      expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
    });
  });
});
