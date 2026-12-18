import { createRef } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { UiLabelsProvider } from '../../labels/ui-labels';
import { DEFAULT_UI_LABELS } from '../../labels/default-ui-labels';
import { TimeDisplay } from './time-display';

const ISO = '2024-06-15T10:30:00.000Z';

describe('TimeDisplay', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders a <time> element with the iso as dateTime attribute', () => {
    const { container } = render(<TimeDisplay iso={ISO} />);
    const el = container.querySelector('time');
    expect(el).not.toBeNull();
    expect(el?.getAttribute('datetime')).toBe(ISO);
  });

  it('renders datetime format by default', () => {
    const { container } = render(<TimeDisplay iso={ISO} />);
    const el = container.querySelector('time');
    expect(el?.textContent).toBeTruthy();
  });

  it('renders date-only format when format="date"', () => {
    const { container } = render(<TimeDisplay iso={ISO} format="date" />);
    const el = container.querySelector('time');
    expect(el?.textContent).toBeTruthy();
  });

  it('renders relative format when format="relative"', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-06-15T10:35:00.000Z')); // 5 min after ISO
    const { container } = render(
      <UiLabelsProvider
        labels={DEFAULT_UI_LABELS}
        format={{
          number: (value) => String(value),
          date: (iso) => iso,
          time: (iso) => iso,
          dateTime: (iso) => iso,
          relativeTime: () => '5m ago',
        }}
      >
        <TimeDisplay iso={ISO} format="relative" />
      </UiLabelsProvider>,
    );
    const el = container.querySelector('time');
    expect(el?.textContent).toBe('5m ago');
  });

  it('forwards ref to the native <time> element', () => {
    const ref = createRef<HTMLTimeElement>();
    render(<TimeDisplay iso={ISO} ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLTimeElement);
  });

  it('applies the className prop to the <time> element', () => {
    const { container } = render(<TimeDisplay iso={ISO} className="muted-text" />);
    expect(container.querySelector('time')).toHaveClass('muted-text');
  });

  it('spreads extra props (e.g., title) onto the <time> element', () => {
    const { container } = render(<TimeDisplay iso={ISO} title="Hover me" />);
    expect(container.querySelector('time')?.getAttribute('title')).toBe('Hover me');
  });
});
