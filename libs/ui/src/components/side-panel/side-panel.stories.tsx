/**
 * SidePanel stories: an open order detail panel with a footer, and the floating variant.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button, SidePanel } from '../../index';

const meta: Meta = { title: 'Components/SidePanel', component: SidePanel, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const Render = ({ floating }: { floating?: boolean }) => {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button tone="secondary" onClick={() => setOpen(true)}>Open panel</Button>
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        floating={floating}
        kicker="Order"
        title="ORD-2026-118342"
        meta="Allegro · 2 items · 159.80 PLN"
        description="Order details and sync status"
        footer={<Button tone="primary">Generate label</Button>}
      >
        <p>Shipped to PrestaShop as order #4821. Waiting for InPost label.</p>
      </SidePanel>
    </>
  );
};

export const Open: Story = { render: () => <Render /> };
export const Floating: Story = { render: () => <Render floating /> };
