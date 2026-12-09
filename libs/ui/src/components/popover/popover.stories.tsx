/**
 * Popover stories: the Radix-wrapped popover, rendered open.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, Popover, PopoverClose, PopoverContent, PopoverTrigger } from '../../index';

const meta: Meta = { title: 'Components/Popover', component: Popover, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

export const Open: Story = {
  render: () => (
    <div style={{ padding: '48px 48px 220px' }}>
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button tone="secondary">Sync options</Button>
        </PopoverTrigger>
        <PopoverContent>
          <p>Re-sync 1,284 offer mappings with Allegro now? This uses about 40 API calls.</p>
          <PopoverClose asChild>
            <Button tone="secondary" className="button--sm">
              Close
            </Button>
          </PopoverClose>
        </PopoverContent>
      </Popover>
    </div>
  ),
};

export const Closed: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button tone="secondary">Sync options</Button>
      </PopoverTrigger>
      <PopoverContent>Re-sync offer mappings with Allegro.</PopoverContent>
    </Popover>
  ),
};

export const Animated: Story = {
  render: () => (
    <div style={{ padding: '48px 48px 220px' }}>
      <Popover defaultOpen>
        <PopoverTrigger asChild>
          <Button tone="secondary">Open with motion</Button>
        </PopoverTrigger>
        <PopoverContent animated>
          <p>The same spring entrance and exit as the top bar's user menu.</p>
        </PopoverContent>
      </Popover>
    </div>
  ),
};
