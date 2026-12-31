import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WordBadge, WordBadgeInfo } from './word-badge';

const pill = (label: string, title = `About ${label}`) => (
  <WordBadge
    kind="todo"
    label={label}
    info={<WordBadgeInfo title={title} text="Do this." action={<a href="#go">Go</a>} />}
  />
);
const button = (label: string): HTMLElement => screen.getByRole('button', { name: `Status: ${label}. Show details` });
const wait = (ms: number): Promise<void> => act(() => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
/** jsdom has no `PointerEvent`: the fields the pill reads are set by hand. */
const pointer = (element: Element, type: 'pointermove' | 'pointerout', init: object): void => {
  const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true }), {});
  for (const [key, value] of Object.entries(init)) Object.defineProperty(event, key, { value });
  fireEvent(element, event);
};
const hover = (element: Element, movementX = 3, pointerType = 'mouse'): void => {
  pointer(element, 'pointermove', { pointerType, movementX, movementY: 0 });
};
const leave = (element: Element): void => {
  pointer(element, 'pointerout', { pointerType: 'mouse', relatedTarget: document.body });
};

describe('WordBadge', () => {
  afterEach(cleanup);

  it('should be plain text, with no chevron, when there is nothing to say', () => {
    const { container } = render(<WordBadge kind="done" label="Delivered" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.textContent).toBe('Delivered');
  });

  it.each(['{Enter}', ' '])('should pin and move focus inside on "%s", and go back on Escape', async (key) => {
    render(pill('To send'));
    button('To send').focus();
    await userEvent.keyboard(key);
    await waitFor(() => { expect(screen.getByRole('link', { name: 'Go' })).toHaveFocus(); });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => { expect(screen.queryByText('Do this.')).toBeNull(); });
    expect(button('To send')).toHaveFocus();
  });

  it('should preview on a moving mouse without taking the focus, and close after it leaves', async () => {
    render(pill('To send'));
    hover(button('To send'));
    expect(screen.queryByText('Do this.')).toBeNull();
    await wait(160);
    expect(screen.getByText('Do this.')).toBeInTheDocument();
    expect(document.body).toHaveFocus();
    leave(button('To send'));
    await waitFor(() => { expect(screen.queryByText('Do this.')).toBeNull(); });
  });

  it.each([
    ['a pointer that did not move, as after a scroll', 0, 'mouse'],
    ['a finger', 3, 'touch'],
  ])('should not preview for %s', async (_, movement, type) => {
    render(pill('To send'));
    hover(button('To send'), movement, type);
    await wait(160);
    expect(screen.queryByText('Do this.')).toBeNull();
  });

  it('should pin a preview on click, stay when the mouse leaves, and close on the next click', async () => {
    render(pill('To send'));
    hover(button('To send'));
    await wait(160);
    fireEvent.click(button('To send'));
    await waitFor(() => { expect(screen.getByRole('link', { name: 'Go' })).toHaveFocus(); });
    leave(button('To send'));
    await wait(220);
    expect(screen.getByText('Do this.')).toBeInTheDocument();
    fireEvent.click(button('To send'));
    await waitFor(() => { expect(screen.queryByText('Do this.')).toBeNull(); });
  });

  it('should keep one panel open at a time', async () => {
    render(<>{pill('To send', 'First')}{pill('Problem', 'Second')}</>);
    fireEvent.click(button('To send'));
    await screen.findByText('First');
    fireEvent.click(button('Problem'));
    await screen.findByText('Second');
    await waitFor(() => { expect(screen.queryByText('First')).toBeNull(); });
  });

  it('should not activate the row it sits in, from the pill or from its panel', async () => {
    const onRow = vi.fn();
    render(<div onClick={onRow} onKeyDown={onRow}>{pill('To send')}</div>);
    fireEvent.click(button('To send'));
    fireEvent.click(await screen.findByText('Do this.'));
    fireEvent.keyDown(screen.getByRole('link', { name: 'Go' }), { key: 'Enter' });
    expect(onRow).not.toHaveBeenCalled();
  });
});
