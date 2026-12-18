import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { StatusCard, StatusCardBadge, type StatusCardTone } from './status-card';

afterEach(cleanup);

describe('StatusCardBadge', () => {
  it.each(['ok', 'wait', 'warn', 'err', 'off'] as StatusCardTone[])(
    'should carry the %s tone class',
    (tone) => {
      render(<StatusCardBadge tone={tone}>State</StatusCardBadge>);
      expect(screen.getByText('State')).toHaveClass(`status-card__badge--${tone}`);
    },
  );

  it('should pulse only when asked', () => {
    const { rerender } = render(<StatusCardBadge tone="wait">A</StatusCardBadge>);
    expect(screen.getByText('A')).not.toHaveClass('is-pulse');
    rerender(
      <StatusCardBadge tone="wait" pulse>
        A
      </StatusCardBadge>,
    );
    expect(screen.getByText('A')).toHaveClass('is-pulse');
  });
});

describe('StatusCard', () => {
  it('should render the panel variant with a heading and the aside after it', () => {
    render(
      <StatusCard icon={<i />} title="Label" aside={<span>badge</span>}>
        body
      </StatusCard>,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Label' })).toBeInTheDocument();
    expect(screen.getByRole('article')).toHaveClass('status-card--panel');
    expect(screen.getByText('badge')).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('should render the compact variant with no heading', () => {
    render(
      <StatusCard variant="compact" icon={<i />} title="Label">
        body
      </StatusCard>,
    );
    expect(screen.getByRole('article')).toHaveClass('status-card--compact');
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('Label')).toBeInTheDocument();
  });
});
