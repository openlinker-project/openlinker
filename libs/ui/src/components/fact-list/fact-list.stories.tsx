/**
 * FactList stories: a boxed and a bare label/value list, with a muted row.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { FactList } from '../../index';
import type { FactRow } from '../../index';

const meta: Meta = { title: 'Components/FactList', component: FactList, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const rows: FactRow[] = [
  { key: 'channel', label: 'Channel', value: 'Allegro' },
  { key: 'total', label: 'Total', value: '249.00 PLN' },
  { key: 'carrier', label: 'Carrier', value: 'InPost Paczkomat' },
  { key: 'tracking', label: 'Tracking', value: 'Not assigned yet', muted: true },
];

export const Default: Story = { render: () => <FactList rows={rows} /> };
export const Bare: Story = { render: () => <FactList rows={rows} bare /> };
