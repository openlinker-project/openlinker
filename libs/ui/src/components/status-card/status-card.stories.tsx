/**
 * StatusCard stories: panel and compact variants with each badge tone, and the flush list panel.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Button, StatusCard, StatusCardBadge } from '../../index';

const meta: Meta = { title: 'Components/StatusCard', component: StatusCard, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const icon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M4 12h16M12 4v16" />
  </svg>
);
const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 };
const flushRow: CSSProperties = { padding: '12px 20px', borderTop: '1px solid var(--border-subtle)' };

export const Panel: Story = {
  render: () => (
    <StatusCard icon={icon} title="Allegro connection" aside={<StatusCardBadge tone="ok">Connected</StatusCardBadge>}>
      Last order sync 2 minutes ago. 1,204 active offers.
    </StatusCard>
  ),
};
export const Flush: Story = {
  render: () => (
    <StatusCard
      flush
      iconTone="warn"
      icon={icon}
      title="This buyer is on the blocklist"
      description="The order is on hold until the hold is released."
      aside={<Button tone="secondary" className="button--sm">Release hold</Button>}
    >
      <div style={flushRow}>Two unpaid parcels</div>
      <div style={flushRow}>Refused a parcel in May</div>
    </StatusCard>
  ),
};
export const Compact: Story = {
  render: () => (
    <div style={stack}>
      <StatusCard variant="compact" icon={icon} title="Webhooks" aside={<StatusCardBadge tone="wait" pulse>Syncing</StatusCardBadge>} />
      <StatusCard variant="compact" icon={icon} title="Token" aside={<StatusCardBadge tone="warn">Expires in 6 days</StatusCardBadge>} />
      <StatusCard variant="compact" icon={icon} title="InPost" aside={<StatusCardBadge tone="err">Auth failing</StatusCardBadge>} />
      <StatusCard variant="compact" icon={icon} title="Erli" aside={<StatusCardBadge tone="off">Disabled</StatusCardBadge>} />
    </div>
  ),
};
