/**
 * Views menu test helpers
 *
 * Since #4557 a list's views live only in the "Views" menu (no tab strip), so
 * a test that picks or inspects a view opens the menu first. Pass the test's
 * own `userEvent` instance when it drives fake timers; without one the clicks
 * go through `fireEvent`.
 *
 * @module test
 */
import { fireEvent, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

async function click(element: HTMLElement, user?: UserEvent): Promise<void> {
  if (user) await user.click(element);
  else fireEvent.click(element);
}

/** Opens the Views menu and returns it (left open). */
export async function openViewsMenu(user?: UserEvent): Promise<HTMLElement> {
  await click(await screen.findByRole('button', { name: /^Views/ }), user);
  return screen.findByRole('dialog', { name: 'Views' });
}

/** The menu item of a view, with the menu left open. */
export async function findViewItem(name: string | RegExp, user?: UserEvent): Promise<HTMLElement> {
  return within(await openViewsMenu(user)).findByRole('button', { name });
}

/** Opens the menu and applies a view. */
export async function pickView(name: string | RegExp, user?: UserEvent): Promise<void> {
  await click(await findViewItem(name, user), user);
}
