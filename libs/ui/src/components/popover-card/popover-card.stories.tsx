/**
 * PopoverCard stories: the card body used inside hover popovers, per tone and with items/footer.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { InfoIcon, NoteIcon, PopoverCard, WarningIcon } from '../../index';

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 320 };

const meta: Meta = { title: 'Components/PopoverCard', component: PopoverCard, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Tones: Story = {
  render: () => (
    <div style={stack}>
      <PopoverCard icon={<WarningIcon />} tone="warning" title="Token expires in 6 days" summary="Refresh Allegro credentials before 2026-12-09." />
      <PopoverCard icon={<WarningIcon />} tone="error" title="Offer rejected" summary="Category 257 requires a brand parameter." />
      <PopoverCard icon={<InfoIcon />} tone="info" title="Synced from PrestaShop" summary="Last update 4 minutes ago." />
      <PopoverCard icon={<NoteIcon />} tone="neutral" title="Buyer note" summary="Please pack as a gift." />
    </div>
  ),
};

export const WithItemsAndFooter: Story = {
  render: () => (
    <div style={stack}>
      <PopoverCard
        icon={<WarningIcon />}
        tone="warning"
        title="3 offers need attention"
        items={['SKU PS-1042: missing EAN', 'SKU PS-2201: price below cost', 'SKU PS-3310: no photo']}
        footer="Open the listings page to fix them."
      />
    </div>
  ),
};
