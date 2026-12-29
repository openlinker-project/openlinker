import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ListToolbar } from './list-toolbar';

describe('ListToolbar', () => {
  it('should render its slots in the fixed order whatever order they are passed in', () => {
    render(
      <ListToolbar
        views={<button type="button">Views</button>}
        columns={<button type="button">Columns</button>}
        filters={<button type="button">Filters</button>}
        search={<input aria-label="Search" />}
      />,
    );
    const toolbar = screen.getByRole('textbox', { name: 'Search' }).parentElement!;
    expect(toolbar).toHaveClass('list-toolbar');
    expect(Array.from(toolbar.children, (child) => child.getAttribute('aria-label') ?? child.textContent)).toEqual([
      'Search',
      'Filters',
      'Columns',
      'Views',
    ]);
  });

  it('should leave out an absent slot and keep the caller class', () => {
    render(<ListToolbar className="extra" search={<input aria-label="Search" />} />);
    const toolbar = screen.getByRole('textbox').parentElement!;
    expect(toolbar).toHaveClass('list-toolbar', 'extra');
    expect(toolbar.children).toHaveLength(1);
  });
});
