/**
 * EmptyState stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, EmptyState } from '../../index';

const DefaultRender = () => (
  <EmptyState
    title="No connections yet"
    message="Connect a marketplace or shop to start syncing orders."
    action={
      <Button tone="primary" className="button--sm">
        Add connection
      </Button>
    }
  />
);

const WithEyebrowRender = () => (
  <EmptyState
    eyebrow="Listings"
    title="No offers on this connection"
    message="Publish a product from the catalogue to create the first Allegro offer."
    action={
      <Button tone="primary" className="button--sm">
        Create offer
      </Button>
    }
  />
);

const NoActionRender = () => (
  <EmptyState
    eyebrow="Filtered view"
    title="No orders match these filters"
    message="Nothing in the last 30 days is both unfulfilled and flagged as blocked. Clear a filter to widen the range."
  />
);

const meta: Meta = {
  title: 'Components/EmptyState',
  component: EmptyState,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <DefaultRender /> };
export const WithEyebrow: Story = { render: () => <WithEyebrowRender /> };
export const NoAction: Story = { render: () => <NoActionRender /> };
