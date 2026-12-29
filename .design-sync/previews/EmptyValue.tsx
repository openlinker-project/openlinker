// Ported from libs/ui/src/components/empty-value/empty-value.stories.tsx (the design book) for design-sync.
// The label is aria-only, so each cell shows the dash in a realistic table cell.
import { EmptyValue } from '@openlinker/ui';

const row = { display: 'flex', gap: 24, fontSize: 14 } as const;

export const Default = () => (
  <div style={row}><span>Allegro order ALG-2026-05-17-882414 · Invoice</span><EmptyValue /></div>
);
export const CustomLabel = () => (
  <div style={row}><span>Shipment INPOST-6210094418 · Tracking</span><EmptyValue label="No tracking number" /></div>
);
