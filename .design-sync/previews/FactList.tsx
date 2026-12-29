// Ported from libs/ui/src/components/fact-list/fact-list.stories.tsx (the design book) for design-sync.
import { FactList } from '@openlinker/ui';
import type { FactRow } from '@openlinker/ui';


const rows: FactRow[] = [
  { key: 'channel', label: 'Channel', value: 'Allegro' },
  { key: 'total', label: 'Total', value: '249.00 PLN' },
  { key: 'carrier', label: 'Carrier', value: 'InPost Paczkomat' },
  { key: 'tracking', label: 'Tracking', value: 'Not assigned yet', muted: true },
];

export const Default = () => <FactList rows={rows} />;
export const Bare = () => <FactList rows={rows} bare />;
