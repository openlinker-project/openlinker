/**
 * FilterToggleButton stories: collapsed, expanded and active-count states.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { FilterToggleButton } from '../../index';

const meta: Meta = { title: 'Components/FilterToggleButton', component: FilterToggleButton, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

function Interactive() {
  const [expanded, setExpanded] = useState(false);
  return <FilterToggleButton expanded={expanded} count={2} controls="orders-filters" onClick={() => setExpanded((v) => !v)} />;
}

export const NoActiveFilters: Story = { render: () => <FilterToggleButton expanded={false} count={0} /> };
export const WithActiveFilters: Story = { render: () => <FilterToggleButton expanded={false} count={3} /> };
export const Expanded: Story = { render: () => <FilterToggleButton expanded count={3} /> };
export const WithShortcut: Story = { render: () => <FilterToggleButton expanded={false} count={0} shortcut="F" /> };
export const Toggle: Story = { render: () => <Interactive /> };
