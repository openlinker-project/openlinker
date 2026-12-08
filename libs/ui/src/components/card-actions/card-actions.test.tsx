import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CardActions } from './card-actions';

afterEach(cleanup);

describe('CardActions', () => {
  it('should render nothing when there is nothing to offer', () => {
    const { container } = render(<CardActions actions={[]} moreLabel="More" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should run an action when clicked', async () => {
    const onClick = vi.fn();
    render(
      <CardActions
        moreLabel="More"
        actions={[{ key: 'print', label: 'Print', tone: 'primary', onClick }]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Print' })).toHaveClass('card-actions__btn--primary');
  });

  it('should keep a disabled action in place and give its reason as the title', async () => {
    const onClick = vi.fn();
    render(
      <CardActions
        moreLabel="More"
        actions={[{ key: 'mail', label: 'Send', disabledReason: 'Available once KSeF accepts it', onClick }]}
      />,
    );
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Available once KSeF accepts it');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('should default to the quiet style', () => {
    render(<CardActions moreLabel="More" actions={[{ key: 'a', label: 'A' }]} />);
    expect(screen.getByRole('button', { name: 'A' })).toHaveClass('card-actions__btn--quiet');
  });

  it('should open an overflow menu and run the chosen item', async () => {
    const onVoid = vi.fn();
    render(
      <CardActions
        moreLabel="More actions"
        actions={[]}
        overflow={[{ key: 'void', label: 'Void the label', onClick: onVoid }]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Void the label' }));
    expect(onVoid).toHaveBeenCalledTimes(1);
  });
});
