import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { StageRail } from './stage-rail';

afterEach(cleanup);

const STEPS = [
  { key: 'a', label: 'Created' },
  { key: 'b', label: 'Labelled' },
  { key: 'c', label: 'Handed over' },
];

describe('StageRail', () => {
  it('should mark earlier steps done and the current one as now', () => {
    render(<StageRail steps={STEPS} at={1} ariaLabel="Stages" />);
    expect(screen.getByText('Created')).toHaveClass('is-done');
    expect(screen.getByText('Labelled')).toHaveClass('is-now');
    expect(screen.getByText('Labelled')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('Handed over')).not.toHaveClass('is-done', 'is-now');
  });

  it('should mark nothing before the first step', () => {
    render(<StageRail steps={STEPS} at={-1} ariaLabel="Stages" />);
    for (const step of STEPS) {
      expect(screen.getByText(step.label)).not.toHaveClass('is-done', 'is-now');
    }
  });

  it('should mark every step done once past the last', () => {
    render(<StageRail steps={STEPS} at={3} ariaLabel="Stages" />);
    for (const step of STEPS) expect(screen.getByText(step.label)).toHaveClass('is-done');
  });

  it('should replace the step at the stop with the stop label and tone', () => {
    render(<StageRail steps={STEPS} at={1} stop={{ tone: 'err', label: 'Failed' }} ariaLabel="Stages" />);
    expect(screen.queryByText('Labelled')).toBeNull();
    expect(screen.getByText('Failed')).toHaveClass('is-stop', 'is-stop--err');
    expect(screen.getByText('Failed')).not.toHaveAttribute('aria-current');
  });

  it('should name the list for assistive technology', () => {
    render(<StageRail steps={STEPS} at={0} ariaLabel="Stages" />);
    expect(screen.getByRole('list', { name: 'Stages' })).toBeInTheDocument();
  });
});
