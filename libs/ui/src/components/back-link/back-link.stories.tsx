/**
 * BackLink stories: the "back to list" link above a detail page.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { BackLink } from '../../index';

const meta: Meta = { title: 'Components/BackLink', component: BackLink, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Default: Story = { render: () => <BackLink to="/orders" label="Orders" /> };
export const Connections: Story = { render: () => <BackLink to="/connections" label="All connections" /> };
