/**
 * NoteChip stories: a quiet pill whose panel explains a fine-but-worth-knowing fact, plain and with a card and an action.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, NoteChip, PopoverCard, SkippedIcon } from '../../index';

const meta: Meta = { title: 'Components/NoteChip', component: NoteChip, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
    <NoteChip label="1 shop skipped">
      This order is not copied to Shoper, because none of its products are published there.
    </NoteChip>
  ),
};
export const WithCardAndAction: Story = {
  render: () => (
    <NoteChip label="1 shop skipped" width={340}>
      <PopoverCard
        tone="neutral"
        icon={<SkippedIcon />}
        title="Not copied to Shoper"
        summary="None of this order's products are published in that shop, so no copy is made there. Publish them, then check again."
        footer={<Button tone="secondary" className="button--sm">Check again</Button>}
      />
    </NoteChip>
  ),
};
