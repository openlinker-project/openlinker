import {
  Button,
  Tooltip,
  TooltipAnimatedContent,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@openlinker/ui';

export const OnAction = () => (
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

export const MenuLook = () => (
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
