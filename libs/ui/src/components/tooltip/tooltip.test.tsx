import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Tooltip,
  TooltipAnimatedContent,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './tooltip';

describe('Tooltip (Radix wrapper)', () => {
  afterEach(cleanup);

  it('shows content when the trigger receives focus', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip>
          <TooltipTrigger>Target</TooltipTrigger>
          <TooltipContent>More info</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );

    await user.tab();
    expect(screen.getAllByText('More info').length).toBeGreaterThan(0);
  });

  it('should look like a one-row menu but stay a tooltip when the animated content is open', () => {
    render(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger>Customers</TooltipTrigger>
          <TooltipAnimatedContent open label="Customers, 342">
            342
          </TooltipAnimatedContent>
        </Tooltip>
      </TooltipProvider>
    );

    expect(screen.getByRole('tooltip')).toHaveTextContent('Customers, 342');
    expect(document.querySelector('.dropdown-menu__content .dropdown-menu__item')).toHaveTextContent('342');
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
});
