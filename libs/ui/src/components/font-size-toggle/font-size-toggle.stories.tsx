/**
 * FontSizeToggle stories: the interface text-size switch.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { FontSizeToggle } from '../../index';

const meta: Meta = { title: 'Components/FontSizeToggle', component: FontSizeToggle, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <FontSizeToggle /> };
