// Ported from libs/ui/src/components/chip/chip.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { Chip } from '@openlinker/ui';


const row: CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap' };

export const Tones = () => (
    <div style={row}>
      <Chip tone="neutral">All orders</Chip>
      <Chip tone="info">New</Chip>
      <Chip tone="review">In review</Chip>
      <Chip tone="success">Shipped</Chip>
      <Chip tone="warning">Awaiting payment</Chip>
      <Chip tone="error">Sync failed</Chip>
    </div>
  );
export const Active = () => (
    <div style={row}>
      <Chip active>Allegro</Chip>
      <Chip>PrestaShop</Chip>
      <Chip>Erli</Chip>
    </div>
  );
