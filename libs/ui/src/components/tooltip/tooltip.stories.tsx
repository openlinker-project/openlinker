/**
 * Tooltip stories. Seeded from the .design-sync previews (real operator copy).
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Button,
  Tooltip,
  TooltipAnimatedContent,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../index';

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

const MenuLookRender = () => (
  <TooltipProvider>
    <Tooltip open>
      <TooltipTrigger asChild>
        <Button tone="secondary" className="button--sm">
          Customers
        </Button>
      </TooltipTrigger>
      <TooltipAnimatedContent open side="right" label="Customers, 342">
        Customers <span className="mono-text">342</span>
      </TooltipAnimatedContent>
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
/** The same box, row and entrance as the dropdown menu, for a name beside an icon. */
export const MenuLook: Story = { render: () => <MenuLookRender /> };
