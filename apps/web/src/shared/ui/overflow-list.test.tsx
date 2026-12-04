import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/test-utils';
import { CLIENT_SEARCH_THRESHOLD } from '../lib/client-search';
import { CollapsibleList, OverflowChips, type OverflowItem } from './overflow-list';

afterEach(cleanup);

function items(n: number): OverflowItem[] {
  return Array.from({ length: n }, (_, i) => ({ key: `k${i}`, searchText: `Shop ${i}`, node: `Shop ${i}` }));
}

describe('OverflowChips', () => {
  it('should render every item and no overflow button when the list fits the limit', () => {
    const { container } = renderWithProviders(<OverflowChips items={items(3)} limit={3} />);
    expect(container.querySelectorAll('.overflow-chips__item')).toHaveLength(3);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('should show only the first items and count the rest in a +N more button', () => {
    const { container } = renderWithProviders(<OverflowChips items={items(7)} limit={2} />);
    expect([...container.querySelectorAll('.overflow-chips__item')].map((n) => n.textContent)).toEqual([
      'Shop 0',
      'Shop 1',
    ]);
    const more = screen.getByRole('button', { name: 'Show all 7' });
    expect(more).toHaveTextContent('+5 more');
  });

  it('should list every item without a search box when the overflow opens on a short list', () => {
    renderWithProviders(<OverflowChips items={items(5)} limit={2} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });
});

describe('CollapsibleList', () => {
  it('should show the item count in the summary', () => {
    renderWithProviders(<CollapsibleList title="Connections" items={items(4)} />);
    expect(screen.getByText('Connections').closest('summary')).toHaveTextContent('4');
  });

  it('should offer search only past the shared threshold', () => {
    const { unmount } = renderWithProviders(
      <CollapsibleList title="Short" items={items(CLIENT_SEARCH_THRESHOLD)} defaultOpen />,
    );
    expect(screen.queryByRole('searchbox')).toBeNull();
    unmount();

    renderWithProviders(<CollapsibleList title="Long" items={items(CLIENT_SEARCH_THRESHOLD + 1)} defaultOpen />);
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('should filter by search text and report how many match', () => {
    const { container } = renderWithProviders(<CollapsibleList title="Long" items={items(15)} defaultOpen />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'shop 1' } });
    const list = within(container.querySelector('.overflow-list__items') as HTMLElement);
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Shop 1',
      'Shop 10',
      'Shop 11',
      'Shop 12',
      'Shop 13',
      'Shop 14',
    ]);
    expect(container.querySelector('.overflow-list__count')).toHaveTextContent('6 of 15');
  });

  it('should say so when nothing matches', () => {
    renderWithProviders(<CollapsibleList title="Long" items={items(15)} defaultOpen />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'erli' } });
    expect(screen.getByText('No matches')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).toBeNull();
  });
});
