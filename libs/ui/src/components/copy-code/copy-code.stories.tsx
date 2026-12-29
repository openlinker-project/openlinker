/**
 * CopyCode stories: a click-to-copy code, with and without a shortened label.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { CopyCode } from '../../index';

const meta: Meta = { title: 'Components/CopyCode', component: CopyCode, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <CopyCode text="FV/2026/12/0042" /> };
export const ShortenedLabel: Story = {
  render: () => <CopyCode text="8f3a21c0-4b2e-11ef-9c1d-0242ac120002" label="8f3a…0002" />,
};
