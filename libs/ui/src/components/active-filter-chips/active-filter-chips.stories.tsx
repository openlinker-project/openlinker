/**
 * ActiveFilterChips stories: the removable strip of applied list filters.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { ActiveFilterChips } from '../../index';
import type { ActiveFilterChip } from '../../index';

const meta: Meta = { title: 'Components/ActiveFilterChips', component: ActiveFilterChips, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const initial = [
  { key: 'status', label: 'Status', value: 'Awaiting shipment' },
  { key: 'channel', label: 'Channel', value: 'Allegro' },
  { key: 'total', label: 'Total', value: '100 - 500 PLN' },
];

const Stateful = ({ clearAll }: { clearAll: boolean }) => {
  const [keys, setKeys] = useState(initial.map((c) => c.key));
  const chips: ActiveFilterChip[] = initial
    .filter((c) => keys.includes(c.key))
    .map((c) => ({ ...c, valueText: c.value, onRemove: () => setKeys((k) => k.filter((x) => x !== c.key)) }));
  return <ActiveFilterChips chips={chips} onClearAll={clearAll ? () => setKeys([]) : undefined} />;
};

export const Default: Story = { render: () => <Stateful clearAll /> };
export const WithoutClearAll: Story = { render: () => <Stateful clearAll={false} /> };
