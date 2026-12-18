/**
 * SalesDocumentMenu tests (#4437, round 11)
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SalesDocumentMenu } from './sales-document-menu';

afterEach(cleanup);

function setup(onTest = vi.fn()): void {
  render(
    <SalesDocumentMenu
      trigger="Add rule"
      label="Add rule"
      items={[
        { label: 'New rule', hint: 'Your own conditions.', onClick: onTest },
        { label: 'Delete', danger: true, onClick: vi.fn() },
      ]}
    />
  );
}

describe('SalesDocumentMenu', () => {
  it('should open on the trigger and focus the first item', () => {
    setup();
    const trigger = screen.getByRole('button', { name: 'Add rule' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: /New rule/ })).toHaveFocus();
  });

  it('should move between items with the arrows and close on Escape back to the trigger', () => {
    setup();
    const trigger = screen.getByRole('button', { name: 'Add rule' });
    fireEvent.click(trigger);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    const remove = screen.getByRole('menuitem', { name: /Delete/ });
    expect(remove).toHaveFocus();
    expect(remove).toHaveClass('is-danger');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('should run an item and close, and close on a click outside', () => {
    const onTest = vi.fn();
    setup(onTest);
    const trigger = screen.getByRole('button', { name: 'Add rule' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: /New rule/ }));
    expect(onTest).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
