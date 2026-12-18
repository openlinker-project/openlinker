/**
 * IconWithOnHoverPopoverTooltip stories: a status icon that reveals detail on hover or focus, per tone.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { IconWithOnHoverPopoverTooltip, InfoIcon, WarningIcon } from '../../index';

const row: CSSProperties = { display: 'flex', gap: 24, padding: 48 };

const meta: Meta = {
  title: 'Components/IconWithOnHoverPopoverTooltip',
  component: IconWithOnHoverPopoverTooltip,
  tags: ['autodocs'],
};
export default meta;
type Story = StoryObj;

export const Tones: Story = {
  render: () => (
    <div style={row}>
      <IconWithOnHoverPopoverTooltip icon={<WarningIcon />} label="Token expires soon" title="Token expires in 6 days" tone="warning">
        Refresh Allegro credentials before 2026-12-09.
      </IconWithOnHoverPopoverTooltip>
      <IconWithOnHoverPopoverTooltip icon={<WarningIcon />} label="Sync failed" title="Sync failed" tone="error">
        HTTP 503 from api.allegro.pl on 12 consecutive attempts.
      </IconWithOnHoverPopoverTooltip>
      <IconWithOnHoverPopoverTooltip icon={<InfoIcon />} label="About this figure" tone="info">
        Net sales exclude VAT and cancelled orders.
      </IconWithOnHoverPopoverTooltip>
      <IconWithOnHoverPopoverTooltip icon={<InfoIcon />} label="Note" tone="neutral">
        Imported from PrestaShop on 2026-11-30.
      </IconWithOnHoverPopoverTooltip>
    </div>
  ),
};

export const OpensUpwardAlignedEnd: Story = {
  render: () => (
    <div style={{ ...row, paddingTop: 160, justifyContent: 'flex-end' }}>
      <IconWithOnHoverPopoverTooltip icon={<WarningIcon />} label="Low stock" tone="warning" placement="up" align="end" width={260}>
        Only 2 units of SKU PS-1042 left across all locations.
      </IconWithOnHoverPopoverTooltip>
    </div>
  ),
};
