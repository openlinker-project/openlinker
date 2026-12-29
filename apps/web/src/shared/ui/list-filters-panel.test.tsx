/**
 * List filter controls tests (#4565)
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListFilters, RadioFilterSection } from './list-filters-panel';

afterEach(cleanup);

const OPTIONS = [
  { value: 'a', label: 'Alpha', count: 3 },
  { value: 'b', label: 'Beta' },
] as const;

describe('RadioFilterSection', () => {
  it('should offer the any choice first and report the picked value', () => {
    const onChange = vi.fn();
    render(<RadioFilterSection title="Source" anyLabel="Any source" value={null} options={OPTIONS} onChange={onChange} defaultOpen />);

    const radios = within(screen.getByRole('radiogroup', { name: 'Source' })).getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Any source', 'Alpha3', 'Beta']);
    expect(radios[0]).toBeChecked();
    fireEvent.click(radios[2]);
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('should summarise the picked label, or the raw value when it is not an option', () => {
    const { rerender } = render(
      <RadioFilterSection title="Source" anyLabel="Any source" value="a" options={OPTIONS} onChange={vi.fn()} />,
    );
    expect(screen.getByText('Alpha', { selector: '.filter-section__summary' })).toBeInTheDocument();

    rerender(<RadioFilterSection title="Source" anyLabel="Any source" value="gone" options={[]} onChange={vi.fn()} />);
    expect(screen.getByText('gone', { selector: '.filter-section__summary' })).toBeInTheDocument();
  });

  it('should lock the choices and say why when another filter decides this one', () => {
    render(
      <RadioFilterSection
        title="Method"
        anyLabel="Any method"
        value={null}
        options={OPTIONS}
        onChange={vi.fn()}
        defaultOpen
        disabledNote="Locked by Processor."
      />,
    );
    expect(screen.getByText('Locked by Processor.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Alpha/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Any method' })).toBeEnabled();
  });
});

describe('ListFilters', () => {
  it('should open the panel from the Filters button and clear from its footer', () => {
    const onClearAll = vi.fn();
    render(
      <ListFilters activeCount={2} onClearAll={onClearAll}>
        <p>section body</p>
      </ListFilters>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByText('section body')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Clear all' }));
    expect(onClearAll).toHaveBeenCalledOnce();
  });
});
