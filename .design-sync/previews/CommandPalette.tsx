// Ported from libs/ui/src/components/command-palette/command-palette.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { CommandPalette, CommandPaletteTrigger } from '@openlinker/ui';
import type { PaletteGroup } from '@openlinker/ui';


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

export const Default = () => <Open />;
export const Loading = () => <Open loading />;
// .shell-topbar__search is display:none below 1024px; the capture viewport is narrower.
export const Trigger = () => <CommandPaletteTrigger onClick={noop} style={{ display: 'inline-flex', position: 'relative' }} />;
