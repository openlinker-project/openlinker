/**
 * Alert stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { Alert, Button } from '../../index';

const stack: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

const TonesRender = () => (
  <div style={stack}>
    <Alert tone="info" title="Webhook signature rotated">
      All inbound webhooks will use the new HMAC key starting next sync.
    </Alert>
    <Alert tone="success" title="Connection verified">
      Reached <span className="mono">allegro.publicapi.v1</span> in 312 ms.
    </Alert>
    <Alert tone="warning" title="Token expires in 6 days">
      Refresh credentials before <span className="mono">2026-05-23</span> to avoid sync failures.
    </Alert>
    <Alert tone="error" title="Offer rejected by Allegro">
      Category 257 requires a brand parameter. 3 offers in this batch are affected.
    </Alert>
  </div>
);

const WithActionRender = () => (
  <div style={stack}>
    <Alert
      tone="warning"
      title="Webhooks will be re-installed on save"
      action={
        <Button tone="secondary" className="button--sm">
          Review changes
        </Button>
      }
    >
      Existing event-replay buffers stay intact. Deliveries paused for roughly 4 seconds.
    </Alert>
    <Alert
      tone="error"
      title="Inventory sync halted"
      action={
        <Button tone="primary" className="button--sm">
          Retry sync
        </Button>
      }
    >
      HTTP 503 from <span className="mono">api.allegro.pl</span> on 12 consecutive attempts.
    </Alert>
  </div>
);

const BodyOnlyRender = () => (
  <div style={stack}>
    <Alert tone="info">
      MCP tools follow these capabilities — an already-connected agent must reconnect to see a
      change.
    </Alert>
    <Alert tone="success">
      Reconciled 1,284 offer mappings. No drift detected against the master catalogue.
    </Alert>
  </div>
);

const meta: Meta = {
  title: 'Components/Alert',
  component: Alert,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Tones: Story = { render: () => <TonesRender /> };
export const WithAction: Story = { render: () => <WithActionRender /> };
export const BodyOnly: Story = { render: () => <BodyOnlyRender /> };
