/**
 * DensityToggle stories: the toggle button and the segmented picker.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { DensityPicker, DensityToggle } from '../../index';

const meta: Meta = { title: 'Components/DensityToggle', component: DensityToggle, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Toggle: Story = { render: () => <DensityToggle /> };
export const Picker: Story = { render: () => <DensityPicker /> };
