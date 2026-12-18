/**
 * TriggerSyncDialog Tests
 *
 * Unit tests for the TriggerSyncDialog component covering rendering, payload
 * field visibility, client-side validation, enqueue submission, success/error
 * feedback, and reset-on-reopen behaviour.
 *
 * @module apps/web/src/features/sync-jobs/components
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createMockApiClient,
  getToastDescription,
  getToastTitle,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { ApiError } from '../../../shared/api/api-error';
import { getMessages } from '../../../shared/i18n';
import type * as ReactRouterDom from 'react-router-dom';
import { TriggerSyncDialog } from './TriggerSyncDialog';
import type { SourceOrderPreview, SyncJobsApi } from '../api/sync.api';

const navigateMock = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactRouterDom>()),
  useNavigate: () => navigateMock,
}));

// jsdom does not implement showModal/close — stub them on HTMLDialogElement
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
});

afterEach(cleanup);

function renderDialog(
  open = true,
  onOpenChange = vi.fn(),
  apiOverrides = {},
  submitDisabled = false,
) {
  const mockApi = createMockApiClient(apiOverrides);
  renderWithProviders(
    <TriggerSyncDialog
      connection={sampleConnection}
      open={open}
      onOpenChange={onOpenChange}
      submitDisabled={submitDisabled}
    />,
    { apiClient: mockApi },
  );
  return { mockApi, onOpenChange };
}

describe('TriggerSyncDialog', () => {
  describe('rendering', () => {
    it('should render job types matching the connection capabilities', () => {
      // sampleConnection supports ProductMaster + InventoryMaster (not Marketplace)
      renderDialog();
      const options = screen.getAllByRole('option');
      const labels = options.map((o) => o.textContent);
      expect(labels).toContain('Sync all products');
      expect(labels).toContain('Sync product by ID');
      expect(labels).toContain('Sync all inventory');
      expect(labels).toContain('Sync inventory by ID');
      expect(labels).toContain('Auto-match variants');
      expect(labels).not.toContain('Sync marketplace offers'); // requires Marketplace capability
      expect(labels).toContain('Propagate inventory to marketplaces');
    });

    it('should not offer a job when its role is supported but turned off on the connection', () => {
      const catalogueOff = {
        ...sampleConnection,
        enabledCapabilities: ['OrderSource' as const],
      };
      renderWithProviders(
        <TriggerSyncDialog connection={catalogueOff} open onOpenChange={vi.fn()} />,
        { apiClient: createMockApiClient() },
      );
      const labels = screen.getAllByRole('option').map((o) => o.textContent);
      expect(labels).not.toContain('Sync all products');
      expect(labels).not.toContain('Sync all inventory');
    });

    it('should not offer the offers sync when the offers role is turned off', () => {
      const offersOff = {
        ...sampleConnection,
        platformType: 'allegro' as const,
        supportedCapabilities: ['OfferManager' as const, 'OfferEventReader' as const, 'OrderSource' as const],
        enabledCapabilities: ['OrderSource' as const],
      };
      renderWithProviders(
        <TriggerSyncDialog connection={offersOff} open onOpenChange={vi.fn()} />,
        { apiClient: createMockApiClient() },
      );
      const labels = screen.getAllByRole('option').map((o) => o.textContent);
      expect(labels).not.toContain('Sync marketplace offers');
    });

    it('should render marketplace jobs for Marketplace-capable connections', () => {
      const allegroConnection = {
        ...sampleConnection,
        platformType: 'allegro' as const,
        supportedCapabilities: ['OfferManager' as const, 'OfferEventReader' as const, 'OrderSource' as const],
        enabledCapabilities: ['OfferManager' as const],
      };
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={allegroConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );
      const options = screen.getAllByRole('option');
      const labels = options.map((o) => o.textContent);
      expect(labels).toContain('Sync marketplace offers');
      expect(labels).not.toContain('Sync all products'); // requires ProductMaster
    });

    it('should render the Invoicing reconcile trigger for Invoicing-capable connections', () => {
      const ksefConnection = {
        ...sampleConnection,
        platformType: 'ksef' as const,
        supportedCapabilities: ['Invoicing'],
        enabledCapabilities: ['Invoicing' as const],
      };
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={ksefConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );
      const options = screen.getAllByRole('option');
      const labels = options.map((o) => o.textContent);
      expect(labels).toContain('Reconcile regulatory status');
      // Inventory fan-out job is now gated to InventoryMaster — must not leak here.
      expect(labels).not.toContain('Propagate inventory to marketplaces');
      expect(labels).not.toContain('Sync all products');
    });

    it('should hide the inventory propagation job when the connection lacks InventoryMaster', () => {
      const invoicingOnlyConnection = {
        ...sampleConnection,
        platformType: 'ksef' as const,
        supportedCapabilities: ['Invoicing'],
        enabledCapabilities: ['Invoicing' as const],
      };
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={invoicingOnlyConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );
      const labels = screen.getAllByRole('option').map((o) => o.textContent);
      expect(labels).not.toContain('Propagate inventory to marketplaces');
    });

    it('should render a neutral empty-state and disable submit when no triggers match', () => {
      const shippingOnlyConnection = {
        ...sampleConnection,
        platformType: 'inpost' as const,
        supportedCapabilities: ['ShippingProviderManager'],
        enabledCapabilities: [],
      };
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={shippingOnlyConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );
      expect(screen.getByText(/no sync triggers available for this connection/i)).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: /job type/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /trigger/i })).toBeDisabled();
    });

    it('should show job description for selected job type', () => {
      renderDialog();
      expect(
        screen.getByText(/enumerate and sync every product from the source catalog/i),
      ).toBeInTheDocument();
    });

    it('should not show text inputs for job types with no required params', () => {
      renderDialog();
      // master.product.syncAll is selected by default — no payload fields
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  describe('payload fields', () => {
    it('should show payload fields when a job type with fields is selected', () => {
      renderDialog();
      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });

      expect(screen.getByLabelText(/external id/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/object type/i)).toBeInTheDocument();
    });

    it('should offer the last check as the default position for marketplace.orders.poll', () => {
      const prestashopConnection = {
        ...sampleConnection,
        platformType: 'prestashop' as const,
        supportedCapabilities: ['OrderSource' as const],
        enabledCapabilities: ['OrderSource' as const],
      };
      renderWithProviders(
        <TriggerSyncDialog connection={prestashopConnection} open onOpenChange={vi.fn()} />,
        { apiClient: createMockApiClient() },
      );

      fireEvent.change(screen.getByRole('combobox', { name: /job type/i }), {
        target: { value: 'marketplace.orders.poll' },
      });

      const position = screen.getByRole('combobox', { name: /read orders from/i });
      expect(position).toHaveValue('');
      expect(screen.queryByLabelText(/^position key/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /change start/i })).not.toBeInTheDocument();
    });

    it('should reveal the key box only after picking the custom position, and require it', async () => {
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog
          connection={{ ...sampleConnection, supportedCapabilities: ['OrderSource' as const] }}
          open
          onOpenChange={vi.fn()}
        />,
        { apiClient: mockApi },
      );
      fireEvent.change(screen.getByRole('combobox', { name: /job type/i }), {
        target: { value: 'marketplace.orders.poll' },
      });
      fireEvent.change(screen.getByRole('combobox', { name: /read orders from/i }), {
        target: { value: '__custom__' },
      });

      fireEvent.click(screen.getByRole('button', { name: /^trigger$/i }));
      expect(await screen.findByText(/enter the position key/i)).toBeInTheDocument();
      expect(mockApi.syncJobs.enqueue).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText(/^position key/i), { target: { value: 'my.orders.key' } });
      fireEvent.click(screen.getByRole('button', { name: /^trigger$/i }));
      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: { schemaVersion: 1, cursorKey: 'my.orders.key', limit: 100 },
          }),
        );
      });
    });

    describe('order range import (#4228)', () => {
      const source = {
        ...sampleConnection,
        platformType: 'prestashop' as const,
        adapterKey: 'prestashop.webservice.v1',
        supportedCapabilities: ['OrderSource' as const],
      };
      const adapter = (orderWindowImport: boolean) => ({
        adapters: {
          list: vi
            .fn()
            .mockResolvedValue([
              {
                adapterKey: 'prestashop.webservice.v1',
                platformType: 'prestashop',
                isDefault: true,
                orderWindowImport,
              },
            ]),
        },
      });

      it('should offer the range import only for a source that can read a window', async () => {
        const mockApi = createMockApiClient(adapter(false));
        renderWithProviders(<TriggerSyncDialog connection={source} open onOpenChange={vi.fn()} />, {
          apiClient: mockApi,
        });
        fireEvent.change(await screen.findByRole('combobox', { name: /job type/i }), {
          target: { value: 'marketplace.orders.poll' },
        });
        await waitFor(() => expect(mockApi.adapters.list).toHaveBeenCalled());

        // Every order source has the scope select since #4458 (one order); only the period needs a window read.
        const scope = screen.getByRole('combobox', { name: /what to sync/i });
        const scopes = Array.from(scope.querySelectorAll('option')).map((o) => o.value);
        expect(scopes).toEqual(['new', 'one']);
        expect(screen.getByRole('combobox', { name: /read orders from/i })).toBeInTheDocument();
      });

      it('should preselect the period when asked to and the shop can read one', async () => {
        renderWithProviders(
          <TriggerSyncDialog
            connection={source}
            open
            onOpenChange={vi.fn()}
            initialJobType="marketplace.orders.poll"
            initialOrderScope="range"
          />,
          { apiClient: createMockApiClient(adapter(true)) },
        );
        // The select renders before the adapter list answers, so wait for the period to be offered.
        await screen.findByRole('option', { name: /between two dates/i });
        await waitFor(() =>
          expect(screen.getByRole('combobox', { name: /what to sync/i })).toHaveValue('range'),
        );
        expect(screen.getByLabelText('First day')).toBeInTheDocument();
      });

      it('should ignore a preselected period when the shop cannot read one', async () => {
        const mockApi = createMockApiClient(adapter(false));
        renderWithProviders(
          <TriggerSyncDialog
            connection={source}
            open
            onOpenChange={vi.fn()}
            initialJobType="marketplace.orders.poll"
            initialOrderScope="range"
          />,
          { apiClient: mockApi },
        );
        await waitFor(() => expect(mockApi.adapters.list).toHaveBeenCalled());
        expect(await screen.findByRole('combobox', { name: /read orders from/i })).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: /what to sync/i })).toHaveValue('new');
        expect(screen.queryByRole('option', { name: /between two dates/i })).not.toBeInTheDocument();
      });

      it('should flag a last day before the first day as soon as it is entered and keep the button off', async () => {
        const mockApi = createMockApiClient(adapter(true));
        renderWithProviders(<TriggerSyncDialog connection={source} open onOpenChange={vi.fn()} />, {
          apiClient: mockApi,
        });
        await screen.findByRole('option', { name: /^sync orders$/i });
        fireEvent.change(screen.getByRole('combobox', { name: /job type/i }), {
          target: { value: 'marketplace.orders.poll' },
        });
        await screen.findByRole('option', { name: /between two dates/i });
        fireEvent.change(screen.getByRole('combobox', { name: /what to sync/i }), {
          target: { value: 'range' },
        });

        fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-10-10' } });
        fireEvent.change(screen.getByLabelText(/^Last day/), { target: { value: '2026-10-01' } });

        expect(screen.getByText('The last day cannot be before the first day')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^trigger$/i })).toBeDisabled();

        fireEvent.change(screen.getByLabelText(/^Last day/), { target: { value: '2026-10-20' } });
        expect(screen.queryByText('The last day cannot be before the first day')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^trigger$/i })).toBeEnabled();
      });

      it('should require the first day and send the range as one import run', async () => {
        const mockApi = createMockApiClient(adapter(true));
        renderWithProviders(<TriggerSyncDialog connection={source} open onOpenChange={vi.fn()} />, {
          apiClient: mockApi,
        });
        await screen.findByRole('option', { name: /^sync orders$/i });
        fireEvent.change(screen.getByRole('combobox', { name: /job type/i }), {
          target: { value: 'marketplace.orders.poll' },
        });
        await screen.findByRole('option', { name: /between two dates/i });
        fireEvent.change(screen.getByRole('combobox', { name: /what to sync/i }), {
          target: { value: 'range' },
        });
        expect(screen.queryByRole('combobox', { name: /read orders from/i })).not.toBeInTheDocument();

        expect(screen.getByRole('button', { name: /^trigger$/i })).toBeDisabled();
        expect(screen.getByText('Choose the first day to continue.')).toBeInTheDocument();
        expect(mockApi.syncJobs.enqueue).not.toHaveBeenCalled();

        fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-10-01' } });
        fireEvent.change(screen.getByLabelText('Import order'), { target: { value: 'newest-first' } });
        expect(screen.getByRole('button', { name: /^trigger$/i })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: /^trigger$/i }));
        await waitFor(() => {
          expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
              jobType: 'marketplace.orders.import',
              payload: expect.objectContaining({
                schemaVersion: 1,
                from: '2026-10-01',
                direction: 'newest-first',
                cursor: null,
                page: 1,
              }),
            })
          );
        });
      });

      describe('opened from "Get orders from a period"', () => {
        function renderGuided(guidedEntrance = true, lookupJobByIdempotencyKey?: SyncJobsApi['lookupJobByIdempotencyKey']) {
          const mockApi = createMockApiClient({
            ...adapter(true),
            syncJobs: {
              // The enqueue answers with a stream entry id, never the job UUID (#4516).
              enqueue: vi.fn().mockResolvedValue({ jobId: '1796684533271-0', status: 'queued' }),
              ...(lookupJobByIdempotencyKey ? { lookupJobByIdempotencyKey } : {}),
            },
          });
          renderWithProviders(
            <TriggerSyncDialog
              connection={source}
              open
              onOpenChange={vi.fn()}
              initialJobType="marketplace.orders.poll"
              initialOrderScope="range"
              guidedEntrance={guidedEntrance}
            />,
            { apiClient: mockApi },
          );
          return mockApi;
        }

        it('should name the dialog and its confirm button after the period read', async () => {
          renderGuided();

          expect(await screen.findByRole('heading', { name: 'Get orders from a period' })).toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'Get orders' })).toBeInTheDocument();
          expect(screen.queryByRole('button', { name: /^trigger$/i })).not.toBeInTheDocument();
          expect(screen.getByRole('option', { name: 'Sync orders' })).toBeInTheDocument();
        });

        it('should keep the generic title when the dialog is not opened for a period', async () => {
          renderWithProviders(<TriggerSyncDialog connection={source} open onOpenChange={vi.fn()} />, {
            apiClient: createMockApiClient(adapter(true)),
          });

          expect(await screen.findByRole('heading', { name: 'Trigger sync' })).toBeInTheDocument();
          expect(screen.getByRole('button', { name: /^trigger$/i })).toBeInTheDocument();
        });

        it('should explain where the dialog came from and focus the first day when guided', async () => {
          renderGuided();

          expect(
            await screen.findByText(/Set up from .Get orders from a period.\. Pick your dates below\./)
          ).toBeInTheDocument();
          await waitFor(() => expect(screen.getByLabelText('First day')).toHaveFocus());
        });

        it('should not show the guided line when the dialog was opened another way', async () => {
          renderGuided(false);

          await screen.findByLabelText('First day');
          expect(screen.queryByText(/Pick your dates below/)).not.toBeInTheDocument();
        });

        it('should disable the confirm button and say why until the first day is set', async () => {
          renderGuided();
          const confirm = await screen.findByRole('button', { name: 'Get orders' });

          expect(confirm).toBeDisabled();
          expect(screen.getByText('Choose the first day to continue.')).toBeInTheDocument();

          fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-10-01' } });

          expect(confirm).toBeEnabled();
          expect(screen.queryByText('Choose the first day to continue.')).not.toBeInTheDocument();
        });

        it('should mark the last day optional and say it is included', async () => {
          renderGuided();

          expect(await screen.findByLabelText('Last day (optional)')).toBeInTheDocument();
          expect(
            screen.getByText('The last day is included. Leave empty to read up to the newest order.')
          ).toBeInTheDocument();
          expect(screen.getByLabelText('Import order')).toBeInTheDocument();
        });

        it('should open the persisted job when View job finds it by its idempotency key', async () => {
          const lookup = vi.fn().mockResolvedValue({ id: '6f1c2b0e-0000-4000-8000-000000000077' });
          renderGuided(true, lookup);
          fireEvent.change(await screen.findByLabelText('First day'), { target: { value: '2026-10-01' } });

          fireEvent.click(screen.getByRole('button', { name: 'Get orders' }));

          const action = await screen.findByText('View job', { selector: '.toast__action' });
          fireEvent.click(action);
          await waitFor(() =>
            expect(navigateMock).toHaveBeenCalledWith('/jobs-logs/6f1c2b0e-0000-4000-8000-000000000077')
          );
          expect(lookup).toHaveBeenCalledWith(
            expect.stringMatching(new RegExp(`^manual:${source.id}:marketplace\\.orders\\.import:`))
          );
        });

        it('should show View job as busy and ignore a second click while the lookup runs', async () => {
          let resolveLookup: (job: { id: string }) => void = () => undefined;
          const lookup = vi.fn().mockReturnValue(
            new Promise<{ id: string }>((resolve) => {
              resolveLookup = resolve;
            })
          );
          renderGuided(true, lookup);
          fireEvent.change(await screen.findByLabelText('First day'), { target: { value: '2026-10-01' } });

          fireEvent.click(screen.getByRole('button', { name: 'Get orders' }));

          const action = await screen.findByText('View job', { selector: '.toast__action' });
          fireEvent.click(action);
          await waitFor(() => expect(action).toBeDisabled());
          expect(action).toHaveAttribute('aria-busy', 'true');
          expect(action.querySelector('.button__spinner')).not.toBeNull();

          fireEvent.click(action);
          expect(lookup).toHaveBeenCalledTimes(1);
          expect(navigateMock).not.toHaveBeenCalledWith('/jobs-logs/6f1c2b0e-0000-4000-8000-000000000078');

          resolveLookup({ id: '6f1c2b0e-0000-4000-8000-000000000078' });
          await waitFor(() =>
            expect(navigateMock).toHaveBeenCalledWith('/jobs-logs/6f1c2b0e-0000-4000-8000-000000000078')
          );
        });

        it('should open the filtered jobs list when View job runs before the worker created the row', async () => {
          renderGuided(true, vi.fn().mockRejectedValue(new Error('not found')));
          fireEvent.change(await screen.findByLabelText('First day'), { target: { value: '2026-10-01' } });

          fireEvent.click(screen.getByRole('button', { name: 'Get orders' }));

          fireEvent.click(await screen.findByText('View job', { selector: '.toast__action' }));
          await waitFor(() =>
            expect(navigateMock).toHaveBeenCalledWith(
              `/jobs-logs?connectionId=${source.id}&jobType=marketplace.orders.import`
            )
          );
          expect(navigateMock).not.toHaveBeenCalledWith(expect.stringContaining('1796684533271-0'));
        });
      });
    });

    it('should list saved order positions and send the chosen one', async () => {
      const mockApi = createMockApiClient({
        cursors: {
          list: vi.fn().mockResolvedValue({
            items: [
              { connectionId: 'c', cursorKey: 'prestashop.orders.dateUpd', value: '1', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' },
              { connectionId: 'c', cursorKey: 'prestashop.orders.lastId', value: '9', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-03T00:00:00Z' },
              { connectionId: 'c', cursorKey: 'prestashop.orders.dateUpd.seededAt', value: 'x', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
            ],
            total: 3,
            limit: 200,
            offset: 0,
          }),
        },
      });
      renderWithProviders(
        <TriggerSyncDialog
          connection={{ ...sampleConnection, supportedCapabilities: ['OrderSource' as const] }}
          open
          onOpenChange={vi.fn()}
        />,
        { apiClient: mockApi },
      );
      fireEvent.change(screen.getByRole('combobox', { name: /job type/i }), {
        target: { value: 'marketplace.orders.poll' },
      });

      const option = await screen.findByRole('option', { name: /prestashop\.orders\.lastId/ });
      expect(screen.queryByRole('option', { name: /seededAt/ })).not.toBeInTheDocument();
      fireEvent.change(screen.getByRole('combobox', { name: /read orders from/i }), {
        target: { value: (option as HTMLOptionElement).value },
      });
      fireEvent.click(screen.getByRole('button', { name: /^trigger$/i }));
      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: { schemaVersion: 1, cursorKey: 'prestashop.orders.lastId', limit: 100 },
          }),
        );
      });
    });

    it('should clear payload fields when job type changes', () => {
      renderDialog();
      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });

      const externalIdInput = screen.getByLabelText(/external id/i);
      fireEvent.change(externalIdInput, { target: { value: '12345' } });
      expect(externalIdInput).toHaveValue('12345');

      fireEvent.change(select, { target: { value: 'master.inventory.syncByExternalId' } });
      expect(screen.getByLabelText(/external id/i)).toHaveValue('');
    });
  });

  describe('one order (#4458)', () => {
    const source = {
      ...sampleConnection,
      platformType: 'prestashop' as const,
      supportedCapabilities: ['OrderSource' as const],
    };
    const ORDER_ID = '3e895572-9297-4d80-b151-353deb95bff6';
    const preview = (overrides: Partial<SourceOrderPreview> = {}): SourceOrderPreview => ({
      connectionId: source.id,
      reference: ORDER_ID,
      externalOrderId: ORDER_ID,
      resolvedFrom: 'order-id',
      orderNumber: null,
      status: 'processing',
      paymentStatus: 'paid',
      placedAt: '2026-12-08T13:32:00.000Z',
      buyerName: 'Jan Kowalski',
      deliveryMethod: 'InPost Paczkomaty',
      lines: [{ name: 'Kubek ceramiczny', quantity: 2, unitPrice: 39, imageUrl: null }],
      total: 78,
      currency: 'PLN',
      internalOrderId: null,
      activeJobId: null,
      ...overrides,
    });

    function renderOneOrder(syncJobs: Partial<SyncJobsApi>, onOpenChange = vi.fn()) {
      const mockApi = createMockApiClient({ syncJobs });
      renderWithProviders(
        <TriggerSyncDialog
          connection={source}
          open
          onOpenChange={onOpenChange}
          initialJobType="marketplace.orders.poll"
        />,
        { apiClient: mockApi },
      );
      fireEvent.change(screen.getByRole('combobox', { name: /what to sync/i }), {
        target: { value: 'one' },
      });
      fireEvent.change(screen.getByLabelText(/order id in/i), { target: { value: ` ${ORDER_ID} ` } });
      return { mockApi, onOpenChange };
    }

    it('should preview the pasted order, fetch it and confirm with a toast', async () => {
      const fetchSourceOrder = vi.fn().mockResolvedValue({
        externalOrderId: ORDER_ID,
        resolvedFrom: 'order-id',
        jobId: '1796684533271-0',
        idempotencyKey: `manual:${source.id}:order:${ORDER_ID}:29967210`,
        internalOrderId: null,
        alreadyQueued: false,
      });
      const previewSourceOrder = vi.fn().mockResolvedValue(preview());
      const { onOpenChange } = renderOneOrder({ previewSourceOrder, fetchSourceOrder });

      expect(
        await screen.findByText('Not in OpenLinker yet. We will fetch it and add it.'),
      ).toBeInTheDocument();
      expect(previewSourceOrder).toHaveBeenCalledWith(source.id, ORDER_ID);
      expect(screen.getByText('Kubek ceramiczny')).toBeInTheDocument();

      const fetch = screen.getByRole('button', { name: /^fetch order$/i });
      expect(fetch).toBeEnabled();
      fireEvent.click(fetch);

      await waitFor(() => expect(fetchSourceOrder).toHaveBeenCalledWith(source.id, ORDER_ID));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(getToastTitle(/adding the order from/i)).toBeInTheDocument();
      expect(getToastDescription(/it will appear on the orders list in a moment/i)).toBeInTheDocument();
    });

    it('should say nothing new was queued when the same order was fetched a moment ago', async () => {
      const fetchSourceOrder = vi.fn().mockResolvedValue({
        externalOrderId: ORDER_ID,
        resolvedFrom: 'order-id',
        jobId: '1796684533271-0',
        idempotencyKey: `manual:${source.id}:order:${ORDER_ID}:29967210`,
        internalOrderId: null,
        alreadyQueued: true,
      });
      const previewSourceOrder = vi.fn().mockResolvedValue(preview());
      const { onOpenChange } = renderOneOrder({ previewSourceOrder, fetchSourceOrder });
      await screen.findByText('Not in OpenLinker yet. We will fetch it and add it.');

      fireEvent.click(screen.getByRole('button', { name: /^fetch order$/i }));

      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(getToastTitle(/this order was fetched a moment ago/i)).toBeInTheDocument();
      expect(getToastDescription(/nothing new was queued/i)).toBeInTheDocument();
    });

    it('should say the source has no such order and keep the button off', async () => {
      const fetchSourceOrder = vi.fn();
      renderOneOrder({
        previewSourceOrder: vi
          .fn()
          .mockRejectedValue(new ApiError('Not found', 404, { code: 'SOURCE_ORDER_NOT_FOUND' })),
        fetchSourceOrder,
      });

      expect(await screen.findByText(/has no such order on this account/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^fetch order$/i })).toBeDisabled();
      expect(fetchSourceOrder).not.toHaveBeenCalled();
    });

    it('should report a failed check as "could not check" and still allow fetching anyway', async () => {
      const previewSourceOrder = vi
        .fn()
        .mockRejectedValue(new ApiError('Bad gateway', 502, { code: 'SOURCE_ORDER_LOOKUP_FAILED' }));
      renderOneOrder({ previewSourceOrder });

      expect(await screen.findByText(/could not check in/i)).toBeInTheDocument();
      expect(screen.queryByText(/has no such order on this account/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^fetch anyway$/i })).toBeEnabled();

      fireEvent.click(screen.getByRole('button', { name: /^check again$/i }));
      await waitFor(() => expect(previewSourceOrder).toHaveBeenCalledTimes(2));
    });

    it('should show an order already being fetched and not offer a second fetch', async () => {
      const fetchSourceOrder = vi.fn();
      renderOneOrder({
        previewSourceOrder: vi.fn().mockResolvedValue(preview({ activeJobId: 'job-9' })),
        fetchSourceOrder,
      });

      expect(await screen.findByText('This order is already being fetched')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /view job/i })).toHaveAttribute('href', '/jobs-logs/job-9');
      expect(screen.getByRole('button', { name: /^fetch order$/i })).toBeDisabled();
      expect(fetchSourceOrder).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it('should block submission and show error when required externalId is empty', async () => {
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });

      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      expect(screen.getByText(/external id is required/i)).toBeInTheDocument();
      expect(mockApi.syncJobs.enqueue).not.toHaveBeenCalled();
    });

    it('should allow submission when optional objectType is empty', async () => {
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });
      fireEvent.change(screen.getByLabelText(/external id/i), { target: { value: 'ext-123' } });

      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('submission', () => {
    it('should call enqueue with correct jobType, payload, and idempotencyKey', async () => {
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      // Submit with default job type (master.product.syncAll)
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            connectionId: sampleConnection.id,
            jobType: 'master.product.syncAll',
            payload: { schemaVersion: 1 },
            idempotencyKey: expect.stringMatching(
              // Suffix is a crypto.randomUUID() value — stable per dialog
              // open cycle so the backend dedup can collapse double-clicks.
              // See #369.
              new RegExp(
                `^manual:${sampleConnection.id}:master\\.product\\.syncAll:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
              ),
            ),
          }),
        );
      });
    });

    it('should omit the position from the marketplace.orders.poll payload', async () => {
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog
          connection={{ ...sampleConnection, supportedCapabilities: ['OrderSource' as const] }}
          open
          onOpenChange={vi.fn()}
        />,
        { apiClient: mockApi },
      );
      fireEvent.change(screen.getByRole('combobox', { name: /job type/i }), {
        target: { value: 'marketplace.orders.poll' },
      });
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            jobType: 'marketplace.orders.poll',
            payload: { schemaVersion: 1, limit: 100 },
          }),
        );
      });
    });

    it('should include payload fields in the enqueue call', async () => {
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });
      fireEvent.change(screen.getByLabelText(/external id/i), { target: { value: 'ext-999' } });
      fireEvent.change(screen.getByLabelText(/object type/i), { target: { value: 'combination' } });

      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            jobType: 'master.product.syncByExternalId',
            payload: { schemaVersion: 1, externalId: 'ext-999', objectType: 'combination' },
          }),
        );
      });
    });

    it('should enqueue the Invoicing reconcile job with schemaVersion and default limit', async () => {
      const ksefConnection = {
        ...sampleConnection,
        platformType: 'ksef' as const,
        supportedCapabilities: ['Invoicing'],
        enabledCapabilities: ['Invoicing' as const],
      };
      const mockApi = createMockApiClient();
      renderWithProviders(
        <TriggerSyncDialog connection={ksefConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      // Reconcile is the only trigger, so it is selected by default. Its optional
      // limit field pre-fills to 100.
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(mockApi.syncJobs.enqueue).toHaveBeenCalledWith(
          expect.objectContaining({
            connectionId: ksefConnection.id,
            jobType: 'invoicing.regulatoryStatus.reconcile',
            payload: { schemaVersion: 1, limit: 100 },
          }),
        );
      });
    });
  });

  describe('success feedback', () => {
    it('should close the dialog and show success toast on successful enqueue', async () => {
      const onOpenChange = vi.fn();
      const mockApi = createMockApiClient({
        syncJobs: { enqueue: vi.fn().mockResolvedValue({ jobId: 'job_42', status: 'queued' }) },
      });
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={onOpenChange} />,
        { apiClient: mockApi },
      );

      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });

      expect(getToastTitle(/sync job enqueued/i)).toBeInTheDocument();
      expect(getToastDescription(/started for/i)).toBeInTheDocument();
    });
  });

  describe('error feedback', () => {
    it('should keep dialog open and show error Alert on enqueue failure', async () => {
      const onOpenChange = vi.fn();
      const mockApi = createMockApiClient({
        syncJobs: {
          enqueue: vi.fn().mockRejectedValue(new ApiError('Connection refused', 503, null)),
        },
      });
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={onOpenChange} />,
        { apiClient: mockApi },
      );

      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));

      await waitFor(() => {
        expect(screen.getByText(getMessages('errors').status['5xx'])).toBeInTheDocument();
      });

      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });
  });

  describe('reset on reopen', () => {
    it('should reset state when dialog is closed and reopened', () => {
      const { rerender } = renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
      );

      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });
      expect(screen.getByLabelText(/external id/i)).toBeInTheDocument();

      // Close then reopen
      rerender(
        <TriggerSyncDialog connection={sampleConnection} open={false} onOpenChange={vi.fn()} />,
      );
      rerender(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
      );

      // Should be back to default job type (no payload fields)
      expect(screen.queryByLabelText(/external id/i)).not.toBeInTheDocument();
    });
  });

  describe('cancel', () => {
    it('should call onOpenChange(false) when Cancel is clicked', () => {
      const { onOpenChange } = renderDialog();
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('idempotency key (#369)', () => {
    it('should reuse the same idempotency key across retries after a failed submit', async () => {
      const enqueue = vi
        .fn()
        .mockRejectedValueOnce(new ApiError('Connection refused', 503, null))
        .mockResolvedValueOnce({ jobId: 'job_retry', status: 'queued' });
      const mockApi = createMockApiClient({ syncJobs: { enqueue } });
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      // First click — rejects
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));
      await waitFor(() => {
        expect(screen.getByText(getMessages('errors').status['5xx'])).toBeInTheDocument();
      });

      // Second click — succeeds (operator retries)
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));
      await waitFor(() => {
        expect(enqueue).toHaveBeenCalledTimes(2);
      });

      const firstKey = (enqueue.mock.calls[0][0] as { idempotencyKey: string }).idempotencyKey;
      const secondKey = (enqueue.mock.calls[1][0] as { idempotencyKey: string }).idempotencyKey;
      expect(firstKey).toBe(secondKey); // stable across retries within the same dialog open cycle
    });

    it('should mint a fresh idempotency key on each dialog open cycle', async () => {
      const enqueue = vi.fn().mockResolvedValue({ jobId: 'job_x', status: 'queued' });
      const mockApi = createMockApiClient({ syncJobs: { enqueue } });

      const { rerender } = renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      // First open + submit
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));
      await waitFor(() => {
        expect(enqueue).toHaveBeenCalledTimes(1);
      });

      // Close then reopen
      rerender(
        <TriggerSyncDialog connection={sampleConnection} open={false} onOpenChange={vi.fn()} />,
      );
      rerender(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
      );

      // Second open + submit
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));
      await waitFor(() => {
        expect(enqueue).toHaveBeenCalledTimes(2);
      });

      const firstKey = (enqueue.mock.calls[0][0] as { idempotencyKey: string }).idempotencyKey;
      const secondKey = (enqueue.mock.calls[1][0] as { idempotencyKey: string }).idempotencyKey;
      expect(firstKey).not.toBe(secondKey); // distinct intents across dialog sessions
    });

    it('should yield a distinct key when switching job types within the same open cycle', async () => {
      const enqueue = vi.fn().mockResolvedValue({ jobId: 'job_x', status: 'queued' });
      const mockApi = createMockApiClient({ syncJobs: { enqueue } });
      renderWithProviders(
        <TriggerSyncDialog connection={sampleConnection} open onOpenChange={vi.fn()} />,
        { apiClient: mockApi },
      );

      // First submit — default job (master.product.syncAll)
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));
      await waitFor(() => {
        expect(enqueue).toHaveBeenCalledTimes(1);
      });

      // Switch job type and submit again — different jobType segment in the key
      const select = screen.getByRole('combobox', { name: /job type/i });
      fireEvent.change(select, { target: { value: 'master.inventory.syncAll' } });
      fireEvent.click(screen.getByRole('button', { name: /trigger/i }));
      await waitFor(() => {
        expect(enqueue).toHaveBeenCalledTimes(2);
      });

      const firstKey = (enqueue.mock.calls[0][0] as { idempotencyKey: string }).idempotencyKey;
      const secondKey = (enqueue.mock.calls[1][0] as { idempotencyKey: string }).idempotencyKey;
      // Full keys differ because the jobType segment differs (master.product vs master.inventory)
      expect(firstKey).not.toBe(secondKey);
      expect(firstKey).toContain(':master.product.syncAll:');
      expect(secondKey).toContain(':master.inventory.syncAll:');
      // UUID suffix is stable across the session
      const firstSuffix = firstKey.split(':').at(-1);
      const secondSuffix = secondKey.split(':').at(-1);
      expect(firstSuffix).toBe(secondSuffix);
    });
  });

  describe('submitDisabled (demo read-only viewer, #1615)', () => {
    it('renders the job type and payload inputs editable while disabling only the Trigger submit', () => {
      renderDialog(true, vi.fn(), {}, true);

      const select = screen.getByRole('combobox', { name: /job type/i });
      expect(select).not.toBeDisabled();
      fireEvent.change(select, { target: { value: 'master.product.syncByExternalId' } });
      expect(select).toHaveValue('master.product.syncByExternalId');

      expect(screen.getByRole('button', { name: /trigger/i })).toBeDisabled();
    });

    it('keeps the Trigger submit enabled when submitDisabled is not set', () => {
      renderDialog();

      expect(screen.getByRole('button', { name: /trigger/i })).not.toBeDisabled();
    });
  });
});
