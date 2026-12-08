// Ported from libs/ui/src/components/popover-card/popover-card.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { Button, ErrorIcon, InfoIcon, NoteIcon, PopoverCard, WarningIcon } from '@openlinker/ui';

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 320 };


export const Tones = () => (
    <div style={stack}>
      <PopoverCard icon={<WarningIcon />} tone="warning" title="Token expires in 6 days" summary="Refresh Allegro credentials before 2026-12-09." />
      <PopoverCard icon={<WarningIcon />} tone="error" title="Offer rejected" summary="Category 257 requires a brand parameter." />
      <PopoverCard icon={<InfoIcon />} tone="info" title="Synced from PrestaShop" summary="Last update 4 minutes ago." />
      <PopoverCard icon={<NoteIcon />} tone="neutral" title="Buyer note" summary="Please pack as a gift." />
    </div>
  );

export const WithItemsAndFooter = () => (
    <div style={stack}>
      <PopoverCard
        icon={<WarningIcon />}
        tone="warning"
        title="3 offers need attention"
        items={['SKU PS-1042: missing EAN', 'SKU PS-2201: price below cost', 'SKU PS-3310: no photo']}
        footer="Open the listings page to fix them."
      />
    </div>
  );

export const WithRows = () => (
    <div style={stack}>
      <PopoverCard icon={<ErrorIcon />} tone="error" title="What stops this offer">
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          <li style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px' }}>
            <span>Erli needs 2 category parameters: Producent, Kod producenta</span>
            <Button tone="secondary" className="button--sm">Fix</Button>
          </li>
          <li style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px' }}>
            <span>No product image</span>
            <Button tone="secondary" className="button--sm">Fix</Button>
          </li>
        </ul>
      </PopoverCard>
    </div>
  );
