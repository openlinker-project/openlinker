/**
 * SortField stories: sortable column headers ascending, descending and inactive, plus a static label.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SortField, SortStack, StaticSortLabel } from '../../index';

const meta: Meta = { title: 'Components/SortField', component: SortField, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const InteractiveRender = () => {
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  return (
    <SortStack>
      <SortField label="Placed" active dir={dir} onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')} ariaLabel="Sort by placed date" />
    </SortStack>
  );
};

const noop = () => {};
export const Interactive: Story = { render: () => <InteractiveRender /> };
export const Inactive: Story = { render: () => <SortField label="Total" active={false} dir="asc" onClick={noop} ariaLabel="Sort by total" /> };
export const EndAligned: Story = {
  render: () => (
    <SortStack end>
      <SortField label="Total" active dir="asc" onClick={noop} ariaLabel="Sort by total" />
    </SortStack>
  ),
};
export const Static: Story = { render: () => <StaticSortLabel label="Channel" /> };
