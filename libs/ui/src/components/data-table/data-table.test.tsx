import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from './data-table';

function mockMobileViewport(): { restore: () => void } {
  const spy = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: query.includes('max-width'),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
  return { restore: () => spy.mockRestore() };
}

interface TestRow {
  createdAt: string;
  id: string;
  name: string;
}

const ROWS: TestRow[] = [
  { id: 'row-b', name: 'Bravo', createdAt: '2026-01-02' },
  { id: 'row-a', name: 'Alpha', createdAt: '2026-01-01' },
];

function renderWithRouter(ui: React.ReactElement): ReturnType<typeof render> {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}


describe('DataTable', () => {
  afterEach(cleanup);

  it('renders rows and headers', () => {
    renderWithRouter(
      <DataTable<TestRow>
        caption="Test rows"
        columns={[
          {
            id: 'name',
            header: 'Name',
            cell: (row): string => row.name,
          },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Bravo')).toBeInTheDocument();
  });

  it('appends rowClassName to the computed row classes rather than replacing them (#3237)', () => {
    renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        rowHref={(row): string => `/things/${row.id}`}
        rowClassName={(row): string => (row.id === 'row-a' ? 'is-flagged' : '')}
      />,
    );

    const rows = screen.getAllByRole('row').slice(1); // drop the header row
    const flaggedRow = rows.find((row) => row.textContent?.includes('Alpha'));
    expect(flaggedRow).toHaveClass('data-table__row');
    // The primitive's own state class must survive alongside the caller's —
    // `rowHref` with no `expandable` produces `data-table__row--linked`.
    expect(flaggedRow).toHaveClass('data-table__row--linked');
    expect(flaggedRow).toHaveClass('is-flagged');

    const unflaggedRow = rows.find((row) => row.textContent?.includes('Bravo'));
    expect(unflaggedRow).not.toHaveClass('is-flagged');
  });

  it('spreads rowAttributes onto the <tr>, dropping the reserved key/className/onClick/style keys (#3237)', () => {
    renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        rowHref={(row): string => `/things/${row.id}`}
        rowAttributes={(row): Record<string, string> => ({
          id: `test-row-${row.id}`,
          'data-testid': 'test-row',
          'data-row-id': row.id,
          // Reserved — must never reach the DOM, or a caller could silently
          // disable the primitive's own row identity/navigation/behaviour.
          key: 'not-the-real-key',
          className: 'should-not-apply',
          onClick: 'should-not-apply',
          style: 'should-not-apply',
        })}
      />,
    );

    const row = document.getElementById('test-row-row-a');
    expect(row).not.toBeNull();
    expect(row).toHaveAttribute('data-testid', 'test-row');
    expect(row).toHaveAttribute('data-row-id', 'row-a');
    expect(row).not.toHaveClass('should-not-apply');
    // The primitive's own computed class list survives — a reserved
    // `className` key was dropped, not merged over it — and so does the
    // `rowHref` navigation class, which a reserved `onClick` override would
    // otherwise have silently disabled.
    expect(row).toHaveClass('data-table__row');
    expect(row).toHaveClass('data-table__row--linked');
  });

  it('drops a poisoned rowAttributes `key` rather than letting it override React reconciliation identity (#3237, follow-up review)', () => {
    // `key` never renders as a DOM attribute either way, so a DOM-only
    // assertion (the test above) cannot prove the sanitizer is doing real
    // work here — it would pass even if `key` were removed from
    // RESERVED_ROW_ATTRIBUTE_KEYS. This test instead proves the actual
    // hazard the reservation prevents: React currently still HONOURS a
    // `key` found inside a spread props object (only warning about it), so
    // an un-sanitized `rowAttributes` returning a constant `key` across
    // renders would make React treat two DIFFERENT rows as the SAME
    // reconciliation node — visible as native, uncontrolled DOM state (an
    // unchecked checkbox) surviving a row swap it should not survive.
    function Table({ rows }: { rows: TestRow[] }): React.ReactElement {
      return (
        <DataTable<TestRow>
          columns={[
            {
              id: 'name',
              header: 'Name',
              cell: (row): React.ReactElement => (
                <label>
                  {row.name}
                  <input type="checkbox" aria-label={`select ${row.name}`} defaultChecked={false} />
                </label>
              ),
            },
          ]}
          rowKey={(row): string => row.id}
          rows={rows}
          // Constant across every row and every render — the poison value a
          // buggy `rowAttributes` implementation might accidentally supply.
          rowAttributes={(): Record<string, string> => ({ key: 'constant-poisoned-key' })}
        />
      );
    }

    const { rerender } = renderWithRouter(<Table rows={[ROWS[1]]} />); // Alpha only
    const alphaCheckbox = screen.getByLabelText('select Alpha');
    fireEvent.click(alphaCheckbox);
    expect(alphaCheckbox).toBeChecked();

    // Swap in a DIFFERENT row (Bravo) under the same MemoryRouter subtree —
    // a genuinely new `<tr>` with `rowKey` = 'row-b', not an update of Alpha's.
    rerender(
      <MemoryRouter>
        <Table rows={[ROWS[0]]} />
      </MemoryRouter>,
    );

    const bravoCheckbox = screen.getByLabelText('select Bravo');
    expect(screen.queryByLabelText('select Alpha')).not.toBeInTheDocument();
    // If the poisoned `key` had leaked through the spread, React would have
    // reconciled Bravo's row onto Alpha's existing DOM node instead of
    // unmounting/remounting it — and the checkbox's native checked state
    // would have incorrectly survived as checked.
    expect(bravoCheckbox).not.toBeChecked();
  });

  it('renders every existing caller unchanged when rowClassName/rowAttributes are omitted (#3237)', () => {
    renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    const row = screen.getByText('Alpha').closest('tr');
    expect(row).toHaveAttribute('class', 'data-table__row');
    expect(row?.getAttribute('id')).toBeNull();
    expect(row?.getAttribute('data-testid')).toBeNull();
  });

  it('renders the provided empty state', () => {
    renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={[]}
        emptyState={<p>No rows available.</p>}
      />,
    );

    expect(screen.getByText('No rows available.')).toBeInTheDocument();
  });

  it('marks sortable columns as sortable and exposes aria-sort', () => {
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          { id: 'name', header: 'Name', cell: (row): string => row.name, sortable: true },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    const header = screen.getByRole('columnheader', { name: /Name/ });
    expect(header).toHaveAttribute('aria-sort', 'none');
    expect(within(header).getByRole('button', { name: /Name/ })).toBeInTheDocument();
  });

  it('toggles sort between none → ascending → descending on repeated clicks', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          {
            id: 'name',
            header: 'Name',
            cell: (row): string => row.name,
            accessor: (row): string => row.name,
            sortable: true,
          },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    const header = screen.getByRole('columnheader', { name: /Name/ });
    await user.click(within(header).getByRole('button', { name: /Name/ }));
    expect(header).toHaveAttribute('aria-sort', 'ascending');

    let bodyRows = screen.getAllByRole('row').filter((row) => row.querySelector('td'));
    expect(bodyRows[0]).toHaveTextContent('Alpha');

    await user.click(within(header).getByRole('button', { name: /Name/ }));
    expect(header).toHaveAttribute('aria-sort', 'descending');

    bodyRows = screen.getAllByRole('row').filter((row) => row.querySelector('td'));
    expect(bodyRows[0]).toHaveTextContent('Bravo');
  });

  it('links the first cell when rowHref is provided', () => {
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          { id: 'name', header: 'Name', cell: (row): string => row.name },
          { id: 'createdAt', header: 'Created', cell: (row): string => row.createdAt },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        rowHref={(row): string => `/things/${row.id}`}
      />,
    );

    const link = screen.getByRole('link', { name: 'Alpha' });
    expect(link).toHaveAttribute('href', '/things/row-a');
  });

  it('emits the hideBelow class on cells and headers for the configured breakpoint', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={[
          { id: 'name', header: 'Name', cell: (row): string => row.name },
          { id: 'createdAt', header: 'Created', cell: (row): string => row.createdAt, hideBelow: 768 },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    expect(container.querySelectorAll('.data-table__cell--hide-below-768').length).toBeGreaterThan(
      0,
    );
  });

  it('navigates when the row is clicked anywhere', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="/"
            element={
              <DataTable<TestRow>
                columns={[
                  { id: 'name', header: 'Name', cell: (row): string => row.name },
                  { id: 'createdAt', header: 'Created', cell: (row): string => row.createdAt },
                ]}
                rowKey={(row): string => row.id}
                rows={ROWS}
                rowHref={(row): string => `/things/${row.id}`}
              />
            }
          />
          <Route path="/things/:id" element={<p>detail page</p>} />
        </Routes>
      </MemoryRouter>,
    );

    const nonLinkCell = screen.getByText('2026-01-02');
    await user.click(nonLinkCell);

    expect(await screen.findByText('detail page')).toBeInTheDocument();
  });

  it('does not navigate when the click originates from a button inside a cell', async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="/"
            element={
              <DataTable<TestRow>
                columns={[
                  { id: 'name', header: 'Name', cell: (row): string => row.name },
                  {
                    id: 'action',
                    header: 'Action',
                    cell: () => (
                      <button type="button" onClick={onAction}>
                        Retry
                      </button>
                    ),
                  },
                ]}
                rowKey={(row): string => row.id}
                rows={ROWS}
                rowHref={(row): string => `/things/${row.id}`}
              />
            }
          />
          <Route path="/things/:id" element={<p>detail page</p>} />
        </Routes>
      </MemoryRouter>,
    );

    const retryButtons = screen.getAllByRole('button', { name: 'Retry' });
    await user.click(retryButtons[0]);

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('detail page')).toBeNull();
  });

  it('renders a mobile card view when the viewport is ≤ 767 px and cardView is provided', () => {
    const viewport = mockMobileViewport();

    try {
      const { container } = renderWithRouter(
        <DataTable<TestRow>
          columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
          rowKey={(row): string => row.id}
          rows={ROWS}
          rowHref={(row): string => `/things/${row.id}`}
          cardView={{
            title: (row): string => row.name,
            subtitle: (row): string => row.createdAt,
          }}
        />,
      );

      const cards = container.querySelectorAll('.data-table__card');
      expect(cards.length).toBe(2);
      expect(cards[0].textContent).toContain('Bravo');
      expect(container.querySelectorAll('.data-table__card-main--link').length).toBe(2);
      expect(container.querySelector('table')).toBeNull();
    } finally {
      viewport.restore();
    }
  });

  it('keeps the card meta slot outside the detail Link', () => {
    const viewport = mockMobileViewport();

    try {
      const onAction = vi.fn();
      const { container } = renderWithRouter(
        <DataTable<TestRow>
          columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
          rowKey={(row): string => row.id}
          rows={ROWS}
          rowHref={(row): string => `/things/${row.id}`}
          cardView={{
            title: (row): string => row.name,
            meta: () => (
              <button type="button" onClick={onAction}>
                Retry
              </button>
            ),
          }}
        />,
      );

      const firstCard = container.querySelector('.data-table__card');
      const retryButton = within(firstCard as HTMLElement).getByRole('button', { name: 'Retry' });
      expect(retryButton.closest('a')).toBeNull();
    } finally {
      viewport.restore();
    }
  });

  it('renders the table (not cards) on desktop even when cardView is provided', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        cardView={{
          title: (row): string => row.name,
        }}
      />,
    );

    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelector('.data-table__cards')).toBeNull();
  });

  it('calls onSortChange when the header button is clicked in controlled mode', () => {
    const onSortChange = vi.fn();
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          {
            id: 'name',
            header: 'Name',
            cell: (row): string => row.name,
            accessor: (row): string => row.name,
            sortable: true,
          },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        sort={[]}
        onSortChange={onSortChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(onSortChange).toHaveBeenCalledTimes(1);
  });

  it('does not reorder rows in manualSorting mode (server already sorted) (#944)', () => {
    // Ascending sort state on `name`, but the table must render ROWS in the
    // given order (Bravo, Alpha) because the server owns ordering.
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          { id: 'name', header: 'Name', cell: (row): string => row.name, sortable: true },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        manualSorting
        sort={[{ id: 'name', desc: false }]}
        onSortChange={vi.fn()}
      />,
    );

    const cells = screen.getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(['Bravo', 'Alpha']);
    // The active column still reflects the controlled sort state in the header.
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('fires onSortChange for a sortable column that has no accessor (server-sorted) (#944)', () => {
    const onSortChange = vi.fn();
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          // No `accessor` — server-sorted column. Must still be clickable.
          { id: 'name', header: 'Name', cell: (row): string => row.name, sortable: true },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        manualSorting
        sort={[]}
        onSortChange={onSortChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(onSortChange).toHaveBeenCalledTimes(1);
  });

  it('mounts a fixed-height scroll container and keeps rendered rows far below the row count when virtualize=true', () => {
    const manyRows: TestRow[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `row-${i}`,
      name: `Row ${i}`,
      createdAt: '2026-01-01',
    }));

    const { container } = renderWithRouter(
      <DataTable<TestRow>
        caption="Large list"
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={manyRows}
        virtualize
        containerHeight={360}
        estimateRowHeight={36}
      />,
    );

    const scroller = container.querySelector('.data-table__virtual-scroller');
    expect(scroller).not.toBeNull();
    expect(scroller).toHaveStyle({ height: '360px' });

    const bodyRows = container.querySelectorAll('tbody tr:not([aria-hidden="true"])');
    expect(bodyRows.length).toBeLessThan(100);
  });

  it('exposes the virtual scroller as a keyboard-accessible scrollable region', () => {
    const manyRows: TestRow[] = Array.from({ length: 50 }, (_, i) => ({
      id: `row-${i}`,
      name: `Row ${i}`,
      createdAt: '2026-01-01',
    }));

    const { container } = renderWithRouter(
      <DataTable<TestRow>
        caption="Sync jobs"
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={manyRows}
        virtualize
      />,
    );

    const scroller = container.querySelector('.data-table__virtual-scroller');
    expect(scroller).toHaveAttribute('tabindex', '0');
    expect(scroller).toHaveAttribute('role', 'region');
    expect(scroller).toHaveAttribute('aria-label', 'Sync jobs (scrollable)');
  });

  it('skips the virtual scroller when the row set is empty', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={[]}
        virtualize
        emptyState={<p>No rows</p>}
      />,
    );

    expect(container.querySelector('.data-table__virtual-scroller')).toBeNull();
    expect(screen.getByText('No rows')).toBeInTheDocument();
  });

  it('disables virtualization and warns when expandable and virtualize are both set (#1634)', async () => {
    const user = userEvent.setup();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { container } = renderWithRouter(
        <DataTable<TestRow>
          columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
          rowKey={(row): string => row.id}
          rows={ROWS}
          virtualize
          expandable={{
            renderDetail: (row) => <p>Detail for {row.name}</p>,
          }}
        />,
      );

      // Virtualization is a no-op while expandable is set — every row renders.
      expect(container.querySelector('.data-table__virtual-scroller')).toBeNull();
      expect(container.querySelectorAll('tbody tr').length).toBe(ROWS.length);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('[DataTable]'));

      // The expand toggle still works correctly (renders detail content), it's
      // just not virtualized.
      const toggle = screen.getAllByRole('button', { name: /Expand row details/ })[0];
      await user.click(toggle);
      expect(screen.getByText('Detail for Bravo')).toBeInTheDocument();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not wrap the table in a scroll container when virtualize is false', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    expect(container.querySelector('.data-table__virtual-scroller')).toBeNull();
  });

  it('exposes the plain (non-virtualized) container as a keyboard-accessible scrollable region', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        caption="Invoices"
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    const dataTableContainer = container.querySelector('.data-table__container');
    expect(dataTableContainer).toHaveAttribute('tabindex', '0');
    expect(dataTableContainer).toHaveAttribute('role', 'region');
    expect(dataTableContainer).toHaveAttribute('aria-label', 'Invoices (scrollable)');
  });

  it('expands and collapses a row detail panel when the row is clicked (#1620)', async () => {
    const user = userEvent.setup();
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        expandable={{
          renderDetail: (row) => <p>Detail for {row.name}</p>,
        }}
      />,
    );

    expect(container.querySelector('.data-table__detail-row')).toBeNull();

    const firstRow = screen.getAllByRole('row').filter((row) => row.querySelector('td'))[0];
    await user.click(firstRow);

    expect(screen.getByText('Detail for Bravo')).toBeInTheDocument();
    expect(firstRow).toHaveClass('data-table__row--expanded');

    await user.click(firstRow);
    expect(screen.queryByText('Detail for Bravo')).toBeNull();
  });

  it('toggles the row detail via the toggle button without double-toggling from row bubbling (#1620)', async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <DataTable<TestRow>
        columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        expandable={{
          renderDetail: (row) => <p>Detail for {row.name}</p>,
        }}
      />,
    );

    const toggle = screen.getAllByRole('button', { name: /Expand row details/ })[0];
    await user.click(toggle);
    expect(screen.getByText('Detail for Bravo')).toBeInTheDocument();
  });

  it('does not expand the row when a checkbox inside the row is clicked (#1620)', async () => {
    const onToggle = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(
      <DataTable<TestRow>
        columns={[
          {
            id: 'select',
            header: 'Select',
            cell: () => <input type="checkbox" aria-label="select-row" onChange={onToggle} />,
          },
          { id: 'name', header: 'Name', cell: (row): string => row.name },
        ]}
        rowKey={(row): string => row.id}
        rows={ROWS}
        expandable={{
          renderDetail: (row) => <p>Detail for {row.name}</p>,
        }}
      />,
    );

    const checkbox = screen.getAllByRole('checkbox', { name: 'select-row' })[0];
    await user.click(checkbox);

    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Detail for/)).toBeNull();
  });

  it('does not mark the container as a scrollable region when rendering mobile cards', () => {
    const { restore } = mockMobileViewport();
    try {
      const { container } = renderWithRouter(
        <DataTable<TestRow>
          cardView={{ title: (row): string => row.name }}
          columns={[{ id: 'name', header: 'Name', cell: (row): string => row.name }]}
          rowKey={(row): string => row.id}
          rows={ROWS}
        />,
      );

      const dataTableContainer = container.querySelector('.data-table__container');
      expect(dataTableContainer).not.toHaveAttribute('tabindex');
      expect(dataTableContainer).not.toHaveAttribute('role');
    } finally {
      restore();
    }
  });

  // ── Frozen leading columns (#1755) ──────────────────────────────────────
  const FREEZE_COLUMNS = [
    { id: 'name', header: 'Name', cell: (row: TestRow): string => row.name },
    { id: 'created', header: 'Created', cell: (row: TestRow): string => row.createdAt },
    { id: 'id', header: 'Ident', cell: (row: TestRow): string => row.id },
  ];

  it('applies the sticky-col class to the first N columns and marks the last frozen one (#1755)', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={FREEZE_COLUMNS}
        rowKey={(row): string => row.id}
        rows={ROWS}
        stickyLeftColumns={2}
      />,
    );

    const headerCells = Array.from(container.querySelectorAll('thead th'));
    // First two columns are frozen; the third is not.
    expect(headerCells[0]).toHaveClass('data-table__sticky-col');
    expect(headerCells[1]).toHaveClass('data-table__sticky-col', 'data-table__sticky-col--last');
    expect(headerCells[2]).not.toHaveClass('data-table__sticky-col');

    // Same freeze pattern on the body cells of the first row.
    const firstBodyRow = container.querySelector('tbody tr');
    const bodyCells = Array.from(firstBodyRow?.querySelectorAll('td') ?? []);
    expect(bodyCells[0]).toHaveClass('data-table__sticky-col');
    expect(bodyCells[1]).toHaveClass('data-table__sticky-col', 'data-table__sticky-col--last');
    expect(bodyCells[2]).not.toHaveClass('data-table__sticky-col');
  });

  it('freezes the expander cell alongside the data columns when expandable (#1755)', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={FREEZE_COLUMNS}
        rowKey={(row): string => row.id}
        rows={ROWS}
        stickyLeftColumns={1}
        expandable={{ renderDetail: (row): string => `detail ${row.id}` }}
      />,
    );

    const headerCells = Array.from(container.querySelectorAll('thead th'));
    // The leading expander cell freezes as part of the identity cluster, and the
    // single frozen data column after it is the boundary.
    expect(headerCells[0]).toHaveClass('data-table__expand-cell', 'data-table__sticky-col');
    expect(headerCells[1]).toHaveClass('data-table__sticky-col', 'data-table__sticky-col--last');
    expect(headerCells[2]).not.toHaveClass('data-table__sticky-col');
  });

  it('does not apply any sticky-col class when stickyLeftColumns is 0 (default) (#1755)', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={FREEZE_COLUMNS}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    expect(container.querySelector('.data-table__sticky-col')).toBeNull();
  });

  it('marks the table as sticky-scrolled once the container is scrolled horizontally (#1755)', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={FREEZE_COLUMNS}
        rowKey={(row): string => row.id}
        rows={ROWS}
        stickyLeftColumns={2}
      />,
    );

    const scrollContainer = container.querySelector('.data-table__container') as HTMLElement;
    const table = container.querySelector('.data-table') as HTMLElement;
    expect(table).not.toHaveClass('data-table--sticky-scrolled');

    Object.defineProperty(scrollContainer, 'scrollLeft', { configurable: true, value: 120 });
    fireEvent.scroll(scrollContainer);
    expect(table).toHaveClass('data-table--sticky-scrolled');
  });

  // ── Pinned footer rail (#1755) ──────────────────────────────────────────
  it('wraps the table and renders the footer rail when a footer is provided (#1755)', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={FREEZE_COLUMNS}
        rowKey={(row): string => row.id}
        rows={ROWS}
        footer={<div data-testid="bulk-bar">Bulk actions</div>}
      />,
    );

    const wrap = container.querySelector('.data-table__wrap');
    expect(wrap).not.toBeNull();
    const rail = wrap?.querySelector('.data-table__footer-rail');
    expect(rail).not.toBeNull();
    // The footer content renders inside the rail, and the scroll region is a
    // sibling of the rail inside the wrap (so page content after DataTable is
    // never covered).
    expect(within(rail as HTMLElement).getByTestId('bulk-bar')).toBeInTheDocument();
    expect(wrap?.querySelector('.data-table__container')).not.toBeNull();
  });

  it('should reserve the footer rail height below the table when a footer is shown (#4570)', () => {
    const offsetHeight = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(48);
    try {
      const { container } = renderWithRouter(
        <DataTable<TestRow>
          columns={FREEZE_COLUMNS}
          rowKey={(row): string => row.id}
          rows={ROWS}
          footer={<div data-testid="bulk-bar">Bulk actions</div>}
        />,
      );

      const wrap = container.querySelector<HTMLElement>('.data-table__wrap');
      // Bar height + the 12 px rest gap, so the resting bar sits under the last row.
      expect(wrap?.style.getPropertyValue('--data-table-footer-rail-reserve')).toBe('60px');
    } finally {
      offsetHeight.mockRestore();
    }
  });

  it('does not wrap the table when no footer is provided (#1755)', () => {
    const { container } = renderWithRouter(
      <DataTable<TestRow>
        columns={FREEZE_COLUMNS}
        rowKey={(row): string => row.id}
        rows={ROWS}
      />,
    );

    expect(container.querySelector('.data-table__wrap')).toBeNull();
    expect(container.querySelector('.data-table__footer-rail')).toBeNull();
  });
});
