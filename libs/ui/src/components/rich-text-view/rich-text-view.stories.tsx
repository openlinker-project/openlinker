/**
 * RichTextView stories: a sanitized product description and the empty state.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { RichTextView } from '../../index';

const meta: Meta = { title: 'Components/RichTextView', component: RichTextView, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = {
  render: () => (
    <RichTextView html="<h2>Cotton T-shirt</h2><p>100% organic cotton, <strong>200 g/m²</strong>.</p><ul><li>Machine wash 40°C</li><li>Sizes S-XXL</li></ul>" />
  ),
};
export const Empty: Story = { render: () => <RichTextView html={null} /> };
export const CustomEmptyLabel: Story = { render: () => <RichTextView html="  " emptyLabel="PrestaShop sent no description" /> };
