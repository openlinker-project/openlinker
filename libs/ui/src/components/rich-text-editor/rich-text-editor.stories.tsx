/**
 * RichTextEditor stories: editing an offer description, the disabled state, and the pre-format placeholder.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { MASTER_DESCRIPTION_FORMAT, RichTextEditor } from '../../index';

const meta: Meta = { title: 'Components/RichTextEditor', component: RichTextEditor, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const noop = () => {};
const initial = '<h2>Cotton T-shirt</h2><p>100% organic cotton, <strong>200 g/m²</strong>.</p><ul><li>Machine wash 40°C</li><li>Sizes S-XXL</li></ul>';

const EditableRender = () => {
  const [value, setValue] = useState(initial);
  return <RichTextEditor format={MASTER_DESCRIPTION_FORMAT} value={value} onChange={setValue} aria-label="Product description" />;
};

export const Editable: Story = { render: () => <EditableRender /> };
export const Disabled: Story = {
  render: () => <RichTextEditor format={MASTER_DESCRIPTION_FORMAT} value={initial} onChange={noop} disabled aria-label="Product description" />,
};
export const Empty: Story = {
  render: () => <RichTextEditor format={MASTER_DESCRIPTION_FORMAT} value="" onChange={noop} placeholder="Describe the product for buyers" aria-label="Product description" />,
};
export const FormatLoading: Story = {
  render: () => <RichTextEditor format={null} value="" onChange={noop} aria-label="Product description" />,
};
