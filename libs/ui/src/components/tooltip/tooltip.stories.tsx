/**
 * Tooltip stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../index';

const OnActionRender = () => (
  <TooltipProvider>
    <Tooltip open>
      <TooltipTrigger asChild>
        <Button tone="secondary" className="button--sm">
          Pause offers
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Sets quantity to 0 on every mapped marketplace. Nothing is deleted.
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
);

const meta: Meta = {
  title: 'Components/Tooltip',
  component: Tooltip,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj;

export const OnAction: Story = { render: () => <OnActionRender /> };
