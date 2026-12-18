/**
 * CardActions stories: primary/quiet/danger actions, a disabled reason, and the overflow menu.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { CardActions } from '../../index';

const meta: Meta = { title: 'Components/CardActions', component: CardActions, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const noop = () => {};

export const Default: Story = {
  render: () => (
    <CardActions
      moreLabel="More actions"
      actions={[
        { key: 'label', label: 'Generate label', tone: 'primary', onClick: noop },
        { key: 'invoice', label: 'Issue invoice', tone: 'quiet', onClick: noop },
      ]}
    />
  ),
};
export const WithOverflow: Story = {
  render: () => (
    <CardActions
      moreLabel="More actions"
      actions={[{ key: 'label', label: 'Generate label', tone: 'primary', onClick: noop }]}
      overflow={[
        { key: 'resync', label: 'Re-sync from Allegro', onClick: noop },
        { key: 'copy', label: 'Copy order ID', onClick: noop },
      ]}
    />
  ),
};
export const DisabledAndDanger: Story = {
  render: () => (
    <CardActions
      moreLabel="More actions"
      actions={[
        { key: 'label', label: 'Generate label', tone: 'primary', disabledReason: 'Order is not paid yet' },
        { key: 'cancel', label: 'Cancel order', tone: 'danger', onClick: noop },
      ]}
    />
  ),
};
