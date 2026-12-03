/**
 * DropdownMenu stories: an open menu with a label, items and a separator.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuAnimatedContent,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../index';

const meta: Meta = { title: 'Components/DropdownMenu', component: DropdownMenu, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Open: Story = {
  render: () => (
    <DropdownMenu open modal={false}>
      <DropdownMenuTrigger asChild>
        <Button tone="secondary">Order actions</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Order 8f3a-21c0</DropdownMenuLabel>
        <DropdownMenuItem>Re-sync from Allegro</DropdownMenuItem>
        <DropdownMenuItem>Copy order ID</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Cancel order</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

const AnimatedRender = () => {
  const [open, setOpen] = useState(true);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button tone="secondary">Connection</Button>
      </DropdownMenuTrigger>
      <DropdownMenuAnimatedContent open={open}>
        <DropdownMenuItem>Test connection</DropdownMenuItem>
        <DropdownMenuItem>Edit credentials</DropdownMenuItem>
      </DropdownMenuAnimatedContent>
    </DropdownMenu>
  );
};
export const Animated: Story = { render: () => <AnimatedRender /> };
