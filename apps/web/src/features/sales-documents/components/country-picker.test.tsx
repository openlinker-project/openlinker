/**
 * CountryPicker tests (#4437)
 */
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/test-utils';
import { CountryPicker } from './country-picker';

/** The switch itself; the closed list's options are still in the DOM, so a name query is ambiguous. */
function trigger(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[aria-haspopup="dialog"]');
  if (!node) throw new Error('no trigger');
  return node;
}

function open(): HTMLElement {
  fireEvent.click(trigger());
  return screen.getByRole('dialog', { name: 'Choose a delivery country' });
}

describe('CountryPicker', () => {
  it('should show the chosen country on the switch and stay closed until clicked', () => {
    renderWithProviders(<CountryPicker value="PL" onPick={vi.fn()} configured={new Set()} />);
    expect(trigger()).toHaveTextContent('Poland');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('should list Poland and its neighbours first, with the configured tag and order counts', () => {
    renderWithProviders(
      <CountryPicker value="PL" onPick={vi.fn()} configured={new Set(['DE'])} orderCounts={{ PL: 41, DE: 1 }} />
    );
    const dialog = open();
    const suggested = within(dialog).getAllByRole('list')[0];
    const codes = within(suggested)
      .getAllByRole('button')
      .map((b) => b.querySelector('.sd-ccode')?.textContent);
    expect(codes).toEqual(['PL', 'DE', 'CZ', 'SK', 'LT', 'UA']);
    const germany = within(suggested).getByRole('button', { name: /Germany/ });
    expect(germany).toHaveTextContent('set');
    expect(germany).toHaveTextContent('1 order');
    expect(within(suggested).getByRole('button', { name: /Poland/ })).toHaveTextContent('41 orders');
    expect(within(suggested).getByRole('button', { name: /Poland/ })).toHaveAttribute('aria-current', 'true');
  });

  it('should find a country by name ignoring accents, and by its code', () => {
    renderWithProviders(<CountryPicker value="PL" onPick={vi.fn()} configured={new Set()} />);
    const dialog = open();
    const search = within(dialog).getByRole('textbox', { name: 'Search countries' });
    fireEvent.change(search, { target: { value: 'cote' } });
    expect(within(dialog).getByRole('button', { name: /Côte d/ })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'ua' } });
    expect(within(dialog).getByRole('button', { name: /Ukraine/ })).toBeInTheDocument();
  });

  it('should say when nothing matches', () => {
    renderWithProviders(<CountryPicker value="PL" onPick={vi.fn()} configured={new Set()} />);
    const dialog = open();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search countries' }), {
      target: { value: 'zzzz' },
    });
    expect(within(dialog).getByText('No country matches "zzzz".')).toBeInTheDocument();
  });

  it('should pick a country and close', () => {
    const onPick = vi.fn();
    renderWithProviders(<CountryPicker value="PL" onPick={onPick} configured={new Set()} />);
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('button', { name: /Czechia/ }));
    expect(onPick).toHaveBeenCalledWith('CZ');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('should move through options with arrow keys and close on Escape, returning focus', () => {
    renderWithProviders(<CountryPicker value="PL" onPick={vi.fn()} configured={new Set()} />);
    const dialog = open();
    const search = within(dialog).getByRole('textbox', { name: 'Search countries' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(within(dialog).getByRole('button', { name: /Poland/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowDown' });
    expect(within(dialog).getByRole('button', { name: /Germany/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
    expect(search).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(trigger()).toHaveFocus();
  });

  it('should render an Add country button with no link to every country in add mode', () => {
    renderWithProviders(<CountryPicker mode="add" onPick={vi.fn()} configured={new Set()} />);
    expect(trigger()).toHaveTextContent('Add country');
    fireEvent.click(trigger());
    expect(screen.queryByRole('link', { name: 'All countries' })).not.toBeInTheDocument();
  });

  it('should link to every country in switch mode', () => {
    renderWithProviders(<CountryPicker value="PL" onPick={vi.fn()} configured={new Set()} />);
    open();
    expect(screen.getByRole('link', { name: 'All countries' })).toHaveAttribute(
      'href',
      '/settings/sales-documents/countries'
    );
  });
});
