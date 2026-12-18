/**
 * StageRail stories: an order progressing through stages, and stopped by an error or cancellation.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { StageRail } from '../../index';

const meta: Meta = { title: 'Components/StageRail', component: StageRail, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const steps = [
  { key: 'placed', label: 'Placed' },
  { key: 'synced', label: 'Synced' },
  { key: 'packed', label: 'Packed' },
  { key: 'shipped', label: 'Shipped' },
];

export const InProgress: Story = { render: () => <StageRail steps={steps} at={1} ariaLabel="Order progress" /> };
export const Complete: Story = { render: () => <StageRail steps={steps} at={3} ariaLabel="Order progress" /> };
export const StoppedByError: Story = {
  render: () => <StageRail steps={steps} at={1} stop={{ tone: 'err', label: 'Sync failed' }} ariaLabel="Order progress" />,
};
export const Cancelled: Story = {
  render: () => <StageRail steps={steps} at={2} stop={{ tone: 'off', label: 'Cancelled' }} ariaLabel="Order progress" />,
};
