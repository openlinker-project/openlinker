/**
 * CommandPalette stories: the open palette with results, loading, and its trigger.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { CommandPalette, CommandPaletteTrigger } from '../../index';
import type { PaletteGroup } from '../../index';

const meta: Meta = { title: 'Components/CommandPalette', component: CommandPalette, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const noop = () => {};
const groups: PaletteGroup[] = [
  {
    key: 'orders',
    heading: 'Orders',
    items: [
      { id: 'o1', label: 'Order 8f3a-21c0', description: 'Allegro - 249.00 PLN', onSelect: noop },
      { id: 'o2', label: 'Order #10442', description: 'PrestaShop - 89.90 EUR', onSelect: noop },
    ],
  },
  {
    key: 'nav',
    heading: 'Go to',
    items: [{ id: 'n1', label: 'Connections', onSelect: noop }],
  },
];

const Open = ({ loading }: { loading?: boolean }) => {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('order');
  return (
    <CommandPalette
      open={open}
      onOpenChange={setOpen}
      query={query}
      onQueryChange={setQuery}
      groups={loading ? [] : groups}
      loading={loading}
    />
  );
};

export const Default: Story = { render: () => <Open /> };
export const Loading: Story = { render: () => <Open loading /> };
export const Trigger: Story = { render: () => <CommandPaletteTrigger onClick={noop} /> };
