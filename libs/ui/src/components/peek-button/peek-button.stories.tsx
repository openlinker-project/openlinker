/**
 * PeekButton stories: an icon button that reveals its label, closed and open, with both icon swaps.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { EditIcon, InfoIcon, PeekButton, TruckIcon } from '../../index';

const meta: Meta = { title: 'Components/PeekButton', component: PeekButton, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

function Toggle() {
  const [open, setOpen] = useState(false);
  return (
    <PeekButton
      icon={open ? <InfoIcon /> : <TruckIcon />}
      iconKey={open ? 'info' : 'truck'}
      label="Shipping"
      open={open}
      onClick={() => setOpen((v) => !v)}
    />
  );
}

export const Closed: Story = { render: () => <PeekButton icon={<TruckIcon />} iconKey="truck" label="Shipping" /> };
export const Open: Story = { render: () => <PeekButton icon={<TruckIcon />} iconKey="truck" label="Shipping" open /> };
export const RevealEndSpin: Story = {
  render: () => <PeekButton icon={<EditIcon />} iconKey="edit" iconSwap="spin" reveal="end" label="Edit offer" />,
};
export const TouchSize: Story = { render: () => <PeekButton icon={<TruckIcon />} iconKey="truck" label="Shipping" touchSize /> };
export const Interactive: Story = { render: () => <Toggle /> };
