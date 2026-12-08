/**
 * SegmentedSwitch stories: icon switch with label modes and the small size.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { SegmentedSwitch } from '../../index';

const meta: Meta = { title: 'Components/SegmentedSwitch', component: SegmentedSwitch, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

type View = 'list' | 'grid';
const icon = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d={d} />
  </svg>
);
const options = [
  { value: 'list' as const, label: 'List', icon: icon('M4 6h16M4 12h16M4 18h16') },
  { value: 'grid' as const, label: 'Grid', icon: icon('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z') },
];

const Render = ({ labels, size }: { labels?: 'always' | 'hover' | 'none'; size?: 'md' | 'sm' }) => {
  const [value, setValue] = useState<View>('list');
  return <SegmentedSwitch aria-label="Offers view" options={options} value={value} onChange={setValue} labels={labels} size={size} />;
};

export const LabelsAlways: Story = { render: () => <Render labels="always" /> };
export const LabelsOnHover: Story = { render: () => <Render labels="hover" /> };
export const IconsOnly: Story = { render: () => <Render labels="none" /> };
export const Small: Story = { render: () => <Render labels="always" size="sm" /> };
