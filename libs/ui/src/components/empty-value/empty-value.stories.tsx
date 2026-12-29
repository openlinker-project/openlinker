/**
 * EmptyValue stories: the default dash and a custom label.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { EmptyValue } from '../../index';

const meta: Meta = { title: 'Components/EmptyValue', component: EmptyValue, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <EmptyValue /> };
export const CustomLabel: Story = { render: () => <EmptyValue label="No tracking number" /> };
