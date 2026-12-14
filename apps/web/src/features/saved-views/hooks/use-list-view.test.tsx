import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSearchParams } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { ColumnsPanel } from '../components/columns-panel';
import { EditedBar } from '../components/edited-bar';
import { RepairBanner } from '../components/repair-banner';
import { ViewsBar } from '../components/views-bar';
import { testRegistry, type TestRow } from '../lib/saved-views.fixtures';
import type { SavedView } from '../lib/saved-view.types';
import { useListView } from './use-list-view';

const now = '2026-11-18T10:00:00.000Z';
const stored = (overrides: Partial<SavedView> & Pick<SavedView, 'id' | 'name'>): SavedView => ({
  pageKey: 'orders',
  scope: 'personal',
  definition: { v: 1, query: 'source=Allegro', sort: { key: 'total', dir: 'desc' }, columns: ['customer', 'total'], parts: {} },
  revision: 3,
  isDefault: false,
  ownerUserId: 'u1',
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

function Harness({ registry = testRegistry }: { registry?: typeof testRegistry }): React.ReactElement {
  const view = useListView<TestRow>({ registry, pageTitle: 'Orders' });
  const [params] = useSearchParams();
  return (
    <div>
      <output data-testid="search">{params.toString()}</output>
      <output data-testid="active">{view.activeView.id}</output>
      <output data-testid="columns">{view.current.columns.join(',')}</output>
      <output data-testid="sort">{`${view.sort.key}:${view.sort.dir}`}</output>
      <output data-testid="ready">{String(view.isReady)}</output>
      <output data-testid="layout">{JSON.stringify(view.layout)}</output>
      <output data-testid="headers">{view.toColumns().map((column) => column.id).join(',')}</output>
      <button type="button" onClick={() => view.setColumns(['total'])}>
        drop-customer
      </button>
      <button type="button" onClick={() => void view.dialogs.onCreate({ name: 'Fresh', scope: 'personal', asDefault: false })}>
        save-as-fresh
      </button>
      <button type="button" onClick={() => view.viewsBar.onDuplicate('mine')}>
        duplicate-mine
      </button>
      <button
        type="button"
        onClick={() => {
          const mine = view.viewsBar.views.find((candidate) => candidate.id === 'mine');
          if (mine) view.dialogs.onDelete(mine);
        }}
      >
        delete-mine
      </button>
      <ViewsBar {...view.viewsBar} />
      {view.editedBar ? <EditedBar {...view.editedBar} /> : null}
      {view.repairBanner ? <RepairBanner {...view.repairBanner} /> : null}
      <ColumnsPanel {...view.columnsPanel} />
    </div>
  );
}

const search = (): URLSearchParams => new URLSearchParams(screen.getByTestId('search').textContent ?? '');
const operator = createAuthenticatedSessionAdapter({
  id: 'user_2',
  username: 'op',
  email: null,
  role: 'operator',
  permissions: [],
});

describe('useListView', () => {
  it('should apply the first built-in view to the address when it carries no state', async () => {
    renderWithProviders(<Harness />, { route: '/orders' });
    await waitFor(() => expect(search().get('view')).toBe('all'));
    expect(search().get('sort')).toBe('created:desc');
    expect(screen.getByTestId('active')).toHaveTextContent('all');
  });

  it('should open the personal default view on load', async () => {
    const apiClient = createMockApiClient({
      savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'mine', name: 'Allegro', isDefault: true })]) },
    });
    renderWithProviders(<Harness />, { route: '/orders', apiClient });
    await waitFor(() => expect(search().get('view')).toBe('mine'));
    expect(search().get('source')).toBe('Allegro');
    expect(search().get('sort')).toBe('total:desc');
  });

  it('should prefer the personal default over a shared default', async () => {
    const apiClient = createMockApiClient({
      savedViews: {
        list: vi.fn().mockResolvedValue([
          stored({ id: 'shared', name: 'Team', scope: 'shared', isDefault: true, ownerUserId: null }),
          stored({ id: 'mine', name: 'Mine', isDefault: true }),
        ]),
      },
    });
    renderWithProviders(<Harness />, { route: '/orders', apiClient });
    await waitFor(() => expect(search().get('view')).toBe('mine'));
  });

  it('should fall back to the first built-in view when the views cannot be loaded', async () => {
    const apiClient = createMockApiClient({ savedViews: { list: vi.fn().mockRejectedValue(new Error('down')) } });
    renderWithProviders(<Harness />, { route: '/orders', apiClient });
    await waitFor(() => expect(search().get('view')).toBe('all'));
  });

  it('should let a deep link win over the default view', async () => {
    const apiClient = createMockApiClient({
      savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'mine', name: 'Allegro', isDefault: true })]) },
    });
    renderWithProviders(<Harness />, { route: '/orders?stage=failed', apiClient });
    await screen.findByTestId('ready');
    await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('attention'));
    expect(search().get('stage')).toBe('failed');
    expect(search().get('source')).toBeNull();
  });

  it('should not report a deep link that matches a built-in view as edited', async () => {
    renderWithProviders(<Harness />, { route: '/orders?stage=failed&sort=created:desc' });
    await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('attention'));
    expect(screen.queryByRole('group', { name: 'Unsaved view changes' })).toBeNull();
  });

  it('should open the view named in the address and restore its columns', async () => {
    const apiClient = createMockApiClient({
      savedViews: {
        list: vi.fn().mockResolvedValue([
          stored({ id: 'cols', name: 'Cols', definition: { v: 1, query: 'source=Allegro', sort: null, columns: ['tags', 'stock'], parts: {} } }),
        ]),
      },
    });
    renderWithProviders(<Harness />, { route: '/orders?view=cols&source=Allegro', apiClient });
    await waitFor(() => expect(screen.getByTestId('columns')).toHaveTextContent('tags,stock'));
  });

  describe('saving', () => {
    async function setup(apiOverrides: Record<string, unknown> = {}, view: Partial<SavedView> = {}, sessionAdapter = createAuthenticatedSessionAdapter()): Promise<{ update: ReturnType<typeof vi.fn> }> {
      const update = vi.fn().mockResolvedValue(stored({ id: 'mine', name: 'Allegro', revision: 4 }));
      const apiClient = createMockApiClient({
        savedViews: {
          list: vi.fn().mockResolvedValue([stored({ id: 'mine', name: 'Allegro', ...view })]),
          update,
          ...apiOverrides,
        },
      });
      renderWithProviders(<Harness />, {
        route: '/orders?view=mine&source=Allegro&sort=total:desc',
        apiClient,
        sessionAdapter,
      });
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('mine'));
      return { update };
    }

    it('should show the Edited bar after a change and clear it on Reset', async () => {
      await setup();
      expect(screen.queryByRole('group', { name: 'Unsaved view changes' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'drop-customer' }));
      expect(await screen.findByRole('group', { name: 'Unsaved view changes' })).toHaveTextContent('Edited · Columns');
      await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
      await waitFor(() => expect(screen.queryByRole('group', { name: 'Unsaved view changes' })).toBeNull());
      expect(screen.getByTestId('columns')).toHaveTextContent('customer,total');
    });

    it('should send the draft with the revision it was loaded at', async () => {
      const { update } = await setup();
      await userEvent.click(screen.getByRole('button', { name: 'drop-customer' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update).toHaveBeenCalledWith('mine', {
        definition: expect.objectContaining({ columns: ['total'], query: 'source=Allegro' }),
        expectedRevision: 3,
      });
    });

    it('should tell the operator when someone else saved first', async () => {
      const conflict = new ApiError('conflict', 409, { code: 'SAVED_VIEW_REVISION_CONFLICT' });
      await setup({ update: vi.fn().mockRejectedValue(conflict) });
      await userEvent.click(screen.getByRole('button', { name: 'drop-customer' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }));
      expect(await screen.findByText(/Someone else changed “Allegro”/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
      // Still edited: nothing was saved.
      expect(screen.getByRole('group', { name: 'Unsaved view changes' })).toBeInTheDocument();
    });

    it('should not let a non-admin overwrite a shared view', async () => {
      await setup({}, { scope: 'shared', ownerUserId: null }, operator);
      await userEvent.click(screen.getByRole('button', { name: 'drop-customer' }));
      expect(await screen.findByRole('button', { name: 'Save as my view…' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    });

    it('should offer an undo when switching away discards edits', async () => {
      await setup();
      await userEvent.click(screen.getByRole('button', { name: 'drop-customer' }));
      await screen.findByRole('group', { name: 'Unsaved view changes' });
      await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
      await userEvent.click(await screen.findByRole('button', { name: /^All orders/ }));
      expect(await screen.findByText('Discarded your changes to “Allegro”.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('mine'));
      expect(screen.getByTestId('columns')).toHaveTextContent('total');
    });
  });

  describe('a view that references something that was removed', () => {
    const broken = {
      definition: { v: 1 as const, query: 'source=Allegro&retired=1', sort: null, columns: ['customer', 'carrierRef'], parts: {} },
    };

    it('should skip the missing items and say so', async () => {
      const apiClient = createMockApiClient({
        savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'old', name: 'Old', ...broken })]) },
      });
      renderWithProviders(<Harness />, { route: '/orders?view=old&source=Allegro', apiClient, sessionAdapter: createAuthenticatedSessionAdapter() });
      expect(await screen.findByRole('alert')).toHaveTextContent('Column “carrierRef” no longer exists.');
      expect(screen.getByRole('alert')).toHaveTextContent('Filter “retired” no longer exists');
      expect(screen.getByTestId('columns')).toHaveTextContent('customer');
      expect(screen.getByTestId('columns')).not.toHaveTextContent('carrierRef');
    });

    it('should save the repaired view when asked to remove the missing items', async () => {
      const update = vi.fn().mockResolvedValue(stored({ id: 'old', name: 'Old' }));
      const apiClient = createMockApiClient({
        savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'old', name: 'Old', ...broken })]), update },
      });
      renderWithProviders(<Harness />, { route: '/orders?view=old&source=Allegro', apiClient, sessionAdapter: createAuthenticatedSessionAdapter() });
      await userEvent.click(await screen.findByRole('button', { name: 'Remove missing items and save' }));
      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update).toHaveBeenCalledWith('old', {
        definition: expect.objectContaining({ columns: ['customer'], query: 'source=Allegro' }),
        expectedRevision: 3,
      });
    });

    it('should hide the banner once dismissed', async () => {
      const apiClient = createMockApiClient({
        savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'old', name: 'Old', ...broken })]) },
      });
      renderWithProviders(<Harness />, { route: '/orders?view=old&source=Allegro', apiClient });
      await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  describe('a list with built-in views only', () => {
    const builtInOnly = { ...testRegistry, pageKey: 'orders-builtin', customViews: false };

    it('should keep the operator\'s columns across a reload', async () => {
      window.localStorage.removeItem('ol.saved-views.orders-builtin.draft.v1');
      const user = userEvent.setup();
      const first = renderWithProviders(<Harness registry={builtInOnly} />, { route: '/orders' });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      await user.click(screen.getByRole('button', { name: 'drop-customer' }));
      await waitFor(() => expect(screen.getByTestId('columns')).toHaveTextContent('total'));
      first.unmount();

      renderWithProviders(<Harness registry={builtInOnly} />, { route: '/orders' });
      await waitFor(() => expect(screen.getByTestId('columns').textContent).toBe('total'));
      window.localStorage.removeItem('ol.saved-views.orders-builtin.draft.v1');
    });

    it('should not report an unknown sort on a list that has no sorts', async () => {
      const sortless = { ...builtInOnly, pageKey: 'orders-sortless', sorts: [] };
      renderWithProviders(<Harness registry={sortless} />, { route: '/orders?sort=old:asc' });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  describe('the personal column layout', () => {
    const key = 'ol.saved-views.layout.user_1.orders.all';
    const legacyKey = 'ol.saved-views.layout.user_1.orders';
    const split = '[["customer"],["total.amount","total.payment"],["total.created"]]';
    const session = createAuthenticatedSessionAdapter;

    async function openPanel(): Promise<void> {
      await userEvent.click(screen.getByRole('button', { name: /Columns & sort/ }));
      await screen.findByRole('dialog', { name: 'Columns & sort' });
    }

    async function closePanel(): Promise<void> {
      const [done] = screen.getAllByRole('button', { name: 'Done' });
      if (done) await userEvent.click(done);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Columns & sort' })).toBeNull());
    }

    it('should render the suggested layout until the operator changes it', async () => {
      window.localStorage.removeItem(key);
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session() });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      expect(screen.getByTestId('layout')).toHaveTextContent('[["customer"],["total.amount","total.payment","total.created"]]');
      expect(screen.getByTestId('headers')).toHaveTextContent('order,customer,total');
    });

    it('should split a field out, keep it across a reload and restore the suggested layout', async () => {
      window.localStorage.removeItem(key);
      const first = renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session() });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      await openPanel();
      await userEvent.click(screen.getByRole('button', { name: 'Put Created beside, in its own column' }));
      await waitFor(() =>
        expect(screen.getByTestId('headers')).toHaveTextContent('order,customer,layout:total.amount+total.payment,layout:total.created'),
      );
      // The view itself is untouched: no Edited bar for a display preference.
      expect(screen.queryByRole('group', { name: 'Unsaved view changes' })).toBeNull();
      first.unmount();

      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session() });
      await waitFor(() =>
        expect(screen.getByTestId('layout')).toHaveTextContent('[["customer"],["total.amount","total.payment"],["total.created"]]'),
      );
      await openPanel();
      await userEvent.click(screen.getByRole('button', { name: 'Restore suggested layout' }));
      await waitFor(() => expect(screen.getByTestId('headers')).toHaveTextContent('order,customer,total'));
      expect(window.localStorage.getItem(key)).toBeNull();
    });

    it('should keep a layout per view: another view shows its own suggested layout', async () => {
      window.localStorage.removeItem(key);
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session() });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      await openPanel();
      await userEvent.click(screen.getByRole('button', { name: 'Put Created beside, in its own column' }));
      await waitFor(() => expect(screen.getByTestId('layout')).toHaveTextContent(split));
      await closePanel();

      await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
      await userEvent.click(await screen.findByRole('button', { name: /^Gift orders/ }));
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('gift'));
      expect(screen.getByTestId('layout')).toHaveTextContent('[["customer"],["total.amount","total.payment","total.created"]]');

      await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
      await userEvent.click(await screen.findByRole('button', { name: /^All orders/ }));
      await waitFor(() => expect(screen.getByTestId('layout')).toHaveTextContent(split));
      window.localStorage.removeItem(key);
    });

    it('should read a layout stored under the old per-list key as the default view layout, once', async () => {
      window.localStorage.removeItem(key);
      window.localStorage.setItem(legacyKey, JSON.stringify([['total.created'], ['customer']]));
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session() });
      await waitFor(() => expect(screen.getByTestId('layout')).toHaveTextContent('[["total.created"],["customer"]]'));
      expect(window.localStorage.getItem(legacyKey)).toBeNull();
      expect(window.localStorage.getItem(key)).not.toBeNull();
      window.localStorage.removeItem(key);
    });

    it('should give a view saved from the screen the layout on screen', async () => {
      window.localStorage.removeItem(key);
      const freshKey = 'ol.saved-views.layout.user_1.orders.fresh';
      const create = vi.fn().mockResolvedValue(stored({ id: 'fresh', name: 'Fresh' }));
      const apiClient = createMockApiClient({ savedViews: { list: vi.fn().mockResolvedValue([]), create } });
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session(), apiClient });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      await openPanel();
      await userEvent.click(screen.getByRole('button', { name: 'Put Created beside, in its own column' }));
      await waitFor(() => expect(screen.getByTestId('layout')).toHaveTextContent(split));
      await closePanel();
      await userEvent.click(screen.getByRole('button', { name: 'save-as-fresh' }));
      await waitFor(() => expect(create).toHaveBeenCalled());
      await waitFor(() => expect(window.localStorage.getItem(freshKey)).toContain('"total.created"'));
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(freshKey);
    });

    it('should give a duplicated view the layout stored for its source', async () => {
      const mineKey = 'ol.saved-views.layout.user_1.orders.mine';
      const copyKey = 'ol.saved-views.layout.user_1.orders.copy';
      window.localStorage.setItem(mineKey, JSON.stringify({ layout: [['total.created'], ['customer']], known: [] }));
      const create = vi.fn().mockResolvedValue(stored({ id: 'copy', name: 'Mine (copy)' }));
      const apiClient = createMockApiClient({
        savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'mine', name: 'Mine' })]), create },
      });
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session(), apiClient });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      await userEvent.click(screen.getByRole('button', { name: 'duplicate-mine' }));
      await waitFor(() => expect(create).toHaveBeenCalled());
      await waitFor(() => expect(window.localStorage.getItem(copyKey)).toBe(window.localStorage.getItem(mineKey)));
      window.localStorage.removeItem(mineKey);
      window.localStorage.removeItem(copyKey);
    });

    it('should drop the stored layout of a deleted view', async () => {
      const mineKey = 'ol.saved-views.layout.user_1.orders.mine';
      window.localStorage.setItem(mineKey, JSON.stringify({ layout: [['customer']], known: [] }));
      const remove = vi.fn().mockResolvedValue(undefined);
      const apiClient = createMockApiClient({
        savedViews: { list: vi.fn().mockResolvedValue([stored({ id: 'mine', name: 'Mine' })]), remove },
      });
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session(), apiClient });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      await userEvent.click(screen.getByRole('button', { name: 'delete-mine' }));
      await waitFor(() => expect(remove).toHaveBeenCalledWith('mine'));
      await waitFor(() => expect(window.localStorage.getItem(mineKey)).toBeNull());
    });

    it('should fall back to the suggested layout when the stored value is corrupt', async () => {
      window.localStorage.setItem(key, '{not json');
      renderWithProviders(<Harness />, { route: '/orders', sessionAdapter: session() });
      await waitFor(() => expect(screen.getByTestId('ready')).toHaveTextContent('true'));
      expect(screen.getByTestId('layout')).toHaveTextContent('[["customer"],["total.amount","total.payment","total.created"]]');
      window.localStorage.removeItem(key);
    });
  });
});
