/**
 * CopyableId stories: a full id, and a shortened label with a human copy name.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { CopyableId } from '../../index';

const meta: Meta = { title: 'Components/CopyableId', component: CopyableId, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <CopyableId id="ol_product_fce2df4d853f4499" /> };
export const ShortLabel: Story = {
  render: () => (
    <CopyableId
      id="3b9c2e10-7d41-4f8a-9e22-61a0c5d7b118"
      label="3b9c2e10…"
      copyLabel="Copy connection ID for Allegro Main"
    />
  ),
};
