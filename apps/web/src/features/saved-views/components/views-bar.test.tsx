import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import type { ListView } from '../lib/saved-view.types';
import { ViewsBar, type ViewsBarProps } from './views-bar';

const definition = { v: 1 as const, query: '', sort: null, columns: [], parts: {} };
const view = (id: string, name: string, scope: ListView['scope'], extra: Partial<ListView> = {}): ListView => ({
  id,
  name,
  scope,
  definition,
  ...extra,
});

function props(overrides: Partial<ViewsBarProps> = {}): ViewsBarProps {
  const views = [
    view('all', 'All orders', 'system', { count: 285 }),
    view('attention', 'Needs attention', 'system', { count: 46, tone: 'error' }),
    view('late', 'Late to ship', 'shared'),
    view('mine', 'My gifts', 'personal'),
  ];
  return {
    activeId: 'all',
    views,
    defaultId: 'all',
    isAdmin: false,
    customViews: true,
    onSelect: vi.fn(),
    onSetDefault: vi.fn(),
    onDuplicate: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onNew: vi.fn(),
    ...overrides,
  };
}

async function openMenu(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
  return screen.findByRole('dialog', { name: 'Views' });
}

describe('ViewsBar', () => {
  it('should render no view tabs, only the Views button', () => {
    renderWithProviders(<ViewsBar {...props()} />);
    expect(screen.queryByRole('group', { name: 'Views' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('should keep the label "Views" but name the active view, and flag a view that needs attention', () => {
    const { container } = renderWithProviders(<ViewsBar {...props({ activeId: 'late' })} />);
    const trigger = screen.getByRole('button', {
      name: 'Views, active: Late to ship. Something in one of the views needs attention',
    });
    expect(trigger).toHaveTextContent(/^Views$/);
    expect(trigger).toHaveAttribute('title', 'Views, active: Late to ship. Something in one of the views needs attention');
    expect(container.querySelector('.sv-views__dot')).not.toBeNull();
  });

  it('should show no attention dot when no error view has anything in it', () => {
    const quiet = props().views.map((item) => (item.tone === 'error' ? { ...item, count: 0 } : item));
    const { container } = renderWithProviders(<ViewsBar {...props({ views: quiet })} />);
    expect(screen.getByRole('button', { name: 'Views, active: All orders' })).toBeInTheDocument();
    expect(container.querySelector('.sv-views__dot')).toBeNull();
  });

  it('should list every view in the menu with its counter and mark the active one', async () => {
    renderWithProviders(<ViewsBar {...props()} />);
    const menu = await openMenu();
    expect(within(menu).getByRole('button', { name: 'All orders, 285' })).toHaveAttribute('aria-current', 'true');
    expect(within(menu).getByRole('button', { name: 'Needs attention, 46' })).not.toHaveAttribute('aria-current');
    expect(within(menu).getByText('46')).toHaveClass('sv-menu__count--err');
    expect(within(menu).getByText('My gifts')).toBeInTheDocument();
  });

  it('should colour a non-zero error counter and leave a zero one quiet', async () => {
    const views = [view('attention', 'Needs attention', 'system', { count: 0, tone: 'error' })];
    renderWithProviders(<ViewsBar {...props({ views })} />);
    const menu = await openMenu();
    expect(within(menu).getByText('0')).not.toHaveClass('sv-menu__count--err');
  });

  it('should select a view from the menu', async () => {
    const onSelect = vi.fn();
    renderWithProviders(<ViewsBar {...props({ onSelect })} />);
    const menu = await openMenu();
    await userEvent.click(within(menu).getByRole('button', { name: 'Needs attention, 46' }));
    expect(onSelect).toHaveBeenCalledWith('attention');
  });

  it('should render the Views button on a list with a single built-in view', () => {
    const only = [view('all', 'All customers', 'system')];
    renderWithProviders(<ViewsBar {...props({ views: only, customViews: false })} />);
    expect(screen.getByRole('button', { name: /^Views/ })).toBeInTheDocument();
  });

  it('should group the menu into built-in, shared and mine', async () => {
    renderWithProviders(<ViewsBar {...props()} />);
    await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
    const menu = await screen.findByRole('dialog', { name: 'Views' });
    expect(within(menu).getByText('Built-in')).toBeInTheDocument();
    expect(within(menu).getByText('Shared')).toBeInTheDocument();
    expect(within(menu).getByText('Mine')).toBeInTheDocument();
    expect(within(menu).getByText('Late to ship')).toBeInTheDocument();
  });

  it('should offer only the built-in group, with no per-view menu, on a list without custom views', async () => {
    const only = [view('all', 'All customers', 'system')];
    renderWithProviders(<ViewsBar {...props({ views: only, customViews: false })} />);
    await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
    const menu = await screen.findByRole('dialog', { name: 'Views' });
    expect(within(menu).queryByText('Shared')).toBeNull();
    expect(within(menu).queryByRole('button', { name: /Actions for/ })).toBeNull();
    expect(within(menu).queryByText(/Save current filters/)).toBeNull();
  });

  describe('read-only state for people who cannot edit a shared view', () => {
    async function openRowMenu(name: string, admin: boolean): Promise<HTMLElement> {
      renderWithProviders(<ViewsBar {...props({ isAdmin: admin })} />);
      await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
      await userEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
      return screen.getByRole('menu', { name });
    }

    it('should let a non-admin duplicate a shared view but not rename or delete it', async () => {
      const menu = await openRowMenu('Late to ship', false);
      expect(within(menu).getByRole('menuitem', { name: 'Duplicate to mine' })).toBeInTheDocument();
      expect(within(menu).queryByRole('menuitem', { name: 'Rename' })).toBeNull();
      expect(within(menu).queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    });

    it('should let an admin rename and delete a shared view', async () => {
      const menu = await openRowMenu('Late to ship', true);
      expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    });

    it('should let anyone rename and delete their own view', async () => {
      const menu = await openRowMenu('My gifts', false);
      expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
    });

    it('should never offer to rename, delete or default a built-in view', async () => {
      const menu = await openRowMenu('Needs attention', true);
      expect(within(menu).queryByRole('menuitem', { name: 'Rename' })).toBeNull();
      expect(within(menu).queryByRole('menuitem', { name: 'Delete' })).toBeNull();
      expect(within(menu).queryByRole('menuitem', { name: 'Open by default' })).toBeNull();
      expect(within(menu).getByRole('menuitem', { name: 'Duplicate to mine' })).toBeInTheDocument();
    });
  });

  it('should not offer pinning any more', async () => {
    renderWithProviders(<ViewsBar {...props()} />);
    await openMenu();
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for My gifts' }));
    const menu = screen.getByRole('menu', { name: 'My gifts' });
    expect(within(menu).queryByRole('menuitem', { name: /strip/ })).toBeNull();
  });

  it('should close only the row menu on the first Escape and the whole menu on the second', async () => {
    renderWithProviders(<ViewsBar {...props()} />);
    await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for My gifts' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'My gifts' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Views' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Views' })).toBeNull();
  });

  it('should start a new view from the menu', async () => {
    const onNew = vi.fn();
    renderWithProviders(<ViewsBar {...props({ onNew })} />);
    await userEvent.click(screen.getByRole('button', { name: /^Views/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Save current filters as new view/ }));
    expect(onNew).toHaveBeenCalled();
  });
});
