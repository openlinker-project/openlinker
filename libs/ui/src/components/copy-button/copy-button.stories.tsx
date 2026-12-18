/**
 * CopyButton stories: chip and icon variants, compact, and the always-open label.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { CopyButton } from '../../index';

const meta: Meta = { title: 'Components/CopyButton', component: CopyButton, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' };

export const Chip: Story = { render: () => <CopyButton value="ol_order_8f3a21c0" display="ol_order_8f3a21c0" /> };
export const Icon: Story = { render: () => <CopyButton variant="icon" value="SKU-TSHIRT-BLK-M" display="SKU-TSHIRT-BLK-M" /> };
export const CompactAndLabelAlways: Story = {
  render: () => (
    <div style={stack}>
      <CopyButton variant="icon" compact value="6852000123456" display="6852000123456" />
      <CopyButton labelAlways value="FV/2026/12/0042" display="FV/2026/12/0042" />
    </div>
  ),
};
