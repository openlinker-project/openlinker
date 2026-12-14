/**
 * DataTable stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DataTable, EntityLabel, SortField, SortStack, StaticSortLabel, StatusBadge } from '../../index';

/**
 * Ported from the cockpit list-page reference at /dev/ui
 * (apps/web/src/pages/dev-ui/sections/patterns-section.tsx): identity column via
 * EntityLabel, status via StatusBadge, mono + tabular figures on every numeric.
 * That composition — not a bare table — is how DataTable is actually used.
 */

const ORDERS = [
  { id: '1', createdAt: '2026-05-17 14:22', internalId: 'ol_order_9f3a', externalId: '#10482', channel: 'Allegro · Main', buyer: 'K. Nowak', total: '€84.20', status: 'success' as const, statusLabel: 'Paid' },
  { id: '2', createdAt: '2026-05-17 13:58', internalId: 'ol_order_7c11', externalId: '#10481', channel: 'Erli', buyer: 'M. Kowalczyk', total: '€132.00', status: 'warning' as const, statusLabel: 'Awaiting stock' },
  { id: '3', createdAt: '2026-05-17 13:04', internalId: 'ol_order_2b8d', externalId: '#10480', channel: 'Allegro · Main', buyer: 'A. Zieliński', total: '€19.99', status: 'error' as const, statusLabel: 'Failed' },
  { id: '4', createdAt: '2026-05-17 12:41', internalId: 'ol_order_5e60', externalId: '#10479', channel: 'WooCommerce', buyer: 'P. Wójcik', total: '€248.50', status: 'success' as const, statusLabel: 'Paid' },
];

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' as const };

const COLUMNS = [
  {
    id: 'createdAt',
    header: 'Created',
    cell: (row: (typeof ORDERS)[number]) => (
      <span style={{ ...mono, color: 'var(--text-secondary)' }}>{row.createdAt}</span>
    ),
  },
  {
    id: 'order',
    header: 'Order',
    cell: (row: (typeof ORDERS)[number]) => <EntityLabel id={row.internalId} name={row.externalId} />,
  },
  { id: 'channel', header: 'Channel', cell: (row: (typeof ORDERS)[number]) => row.channel },
  { id: 'buyer', header: 'Buyer', cell: (row: (typeof ORDERS)[number]) => row.buyer },
  {
    id: 'total',
    header: 'Total',
    cell: (row: (typeof ORDERS)[number]) => <span style={mono}>{row.total}</span>,
  },
  {
    id: 'status',
    header: 'Status',
    cell: (row: (typeof ORDERS)[number]) => (
      <StatusBadge tone={row.status} withDot>{row.statusLabel}</StatusBadge>
    ),
  },
];

const OrdersCockpitRender = () => (
  <DataTable caption="Recent orders" columns={COLUMNS} rows={ORDERS} rowKey={(row) => row.id} />
);

const EmptyRender = () => (
  <DataTable
    caption="Recent orders"
    columns={COLUMNS}
    rows={[]}
    rowKey={(row) => row.id}
    emptyState="No orders in the selected window."
  />
);

/**
 * A header row mixing plain text, sort buttons and static labels, left and right
 * aligned. Every label has to sit on one baseline (#4557); the saved-views lists
 * build exactly this mix.
 */
const noop = () => {};
const MIXED_COLUMNS = [
  {
    id: 'order',
    header: <SortField label="Order" active dir="asc" onClick={noop} ariaLabel="Order, sorted ascending" />,
    cell: (row: (typeof ORDERS)[number]) => <EntityLabel id={row.internalId} name={row.externalId} />,
  },
  { id: 'channel', header: 'Channel', cell: (row: (typeof ORDERS)[number]) => row.channel },
  {
    id: 'buyer',
    header: <StaticSortLabel label="Buyer" />,
    cell: (row: (typeof ORDERS)[number]) => row.buyer,
  },
  {
    id: 'total',
    align: 'right' as const,
    header: (
      <SortStack end>
        <SortField label="Total" active={false} dir="asc" onClick={noop} ariaLabel="Total, sort" />
      </SortStack>
    ),
    cell: (row: (typeof ORDERS)[number]) => <span style={mono}>{row.total}</span>,
  },
  { id: 'createdAt', align: 'right' as const, header: 'Created', cell: (row: (typeof ORDERS)[number]) => row.createdAt },
];

const MixedHeadersRender = () => (
  <DataTable caption="Recent orders" columns={MIXED_COLUMNS} rows={ORDERS} rowKey={(row) => row.id} />
);

const meta: Meta = {
  title: 'Components/DataTable',
  component: DataTable,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const OrdersCockpit: Story = { render: () => <OrdersCockpitRender /> };
export const Empty: Story = { render: () => <EmptyRender /> };
export const MixedHeaders: Story = { render: () => <MixedHeadersRender /> };
