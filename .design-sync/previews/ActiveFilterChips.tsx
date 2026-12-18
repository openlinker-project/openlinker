// Ported from libs/ui/src/components/active-filter-chips/active-filter-chips.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { ActiveFilterChips } from '@openlinker/ui';
import type { ActiveFilterChip } from '@openlinker/ui';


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

export const Default = () => <Stateful clearAll />;
export const WithoutClearAll = () => <Stateful clearAll={false} />;
