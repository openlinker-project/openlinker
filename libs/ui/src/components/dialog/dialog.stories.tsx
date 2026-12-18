/**
 * Dialog stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../index';

const noop = () => {};

const TriggerSyncRender = () => (
  <Dialog open modal={false} onOpenChange={noop}>
    <DialogContent onOpenAutoFocus={(e: Event) => e.preventDefault()}>
      <DialogTitle>Trigger sync job</DialogTitle>
      <DialogDescription>
        Enqueue a one-off job for <span className="mono">Allegro · Main store</span>. The job runs
        on the next worker tick.
      </DialogDescription>
      <div style={{ display: 'grid', gap: 'var(--space-3)', padding: 'var(--space-1) 0' }}>
        <label style={{ display: 'grid', gap: 'var(--space-1)' }}>
          <span className="muted-text">Job type</span>
          <span className="mono">marketplace.offers.sync</span>
        </label>
        <label style={{ display: 'grid', gap: 'var(--space-1)' }}>
          <span className="muted-text">Idempotency key</span>
          <span className="mono">sync:8f21c4:2026-08-22T09:14Z</span>
        </label>
      </div>
      <DialogFooter>
        <Button tone="secondary">Cancel</Button>
        <Button tone="primary">Enqueue job</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

const meta: Meta = {
  title: 'Components/Dialog',
  component: Dialog,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const TriggerSync: Story = { render: () => <TriggerSyncRender /> };
