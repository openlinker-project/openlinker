/**
 * ConfirmDialog stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConfirmDialog } from '../../index';

const noop = () => {};

const DisableConnectionRender = () => (
  <ConfirmDialog
    open
    tone="danger"
    title="Disable connection?"
    description={
      <>
        This stops order ingestion from <span className="mono">Allegro · Main store</span>.
        Existing jobs finish. 412 mapped offers stay published.
      </>
    }
    confirmLabel="Disable connection"
    cancelLabel="Keep active"
    onConfirm={noop}
    onOpenChange={noop}
  />
);

const PublishBatchRender = () => (
  <ConfirmDialog
    open
    title="Publish 38 offers to Erli?"
    description={
      <>
        6 variants are already listed there and will be skipped, not duplicated. The remaining
        32 are enqueued as <span className="mono">marketplace.offer.create</span> jobs.
      </>
    }
    confirmLabel="Publish remaining variants"
    onConfirm={noop}
    onOpenChange={noop}
  />
);

const ConfirmingRender = () => (
  <ConfirmDialog
    open
    tone="danger"
    isConfirming
    title="Cancel order OL-40218?"
    description="Restoring stock on 3 marketplaces and notifying the buyer. This cannot be undone."
    confirmLabel="Cancelling…"
    onConfirm={noop}
    onOpenChange={noop}
  />
);

const meta: Meta = {
  title: 'Components/ConfirmDialog',
  component: ConfirmDialog,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const DisableConnection: Story = { render: () => <DisableConnectionRender /> };
export const PublishBatch: Story = { render: () => <PublishBatchRender /> };
export const Confirming: Story = { render: () => <ConfirmingRender /> };
