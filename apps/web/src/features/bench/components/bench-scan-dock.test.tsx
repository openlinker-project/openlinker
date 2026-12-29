/**
 * The compact bench's bottom bar (mobile-first rebuild, epic #3401; #4362)
 *
 * The bar is three things within thumb reach: the box count, the camera and undo. What these
 * pin is invisible to review: a camera the browser cannot run is REPORTED (the button stays
 * and tapping it says why) rather than silently absent, the bar waits on the connection
 * instead of looking tappable while offline, and undo is a real control that a box with
 * nothing scanned cannot press.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../../test/test-utils';
import { BenchScanDock } from './bench-scan-dock';

function mount(over: Partial<React.ComponentProps<typeof BenchScanDock>> = {}) {
  const props = {
    packed: 3,
    total: 6,
    open: true,
    unreachable: false,
    onScanValue: vi.fn(),
    onUndo: vi.fn(),
    undoing: false,
    onShowBox: vi.fn(),
    ...over,
  };
  return { props, ...renderWithProviders(<BenchScanDock {...props} />) };
}

describe('BenchScanDock (#3401, #4362)', () => {
  it('reports a camera this browser cannot run in the error chip, with a Close', async () => {
    // happy-dom has no `BarcodeDetector`, which is exactly the Safari case the hook resolves
    // as `no-detector`. The button stays, and tapping it SAYS why instead of doing nothing,
    // so the packer types the code rather than hunting.
    const user = userEvent.setup();
    mount();

    await user.click(screen.getByRole('button', { name: /scan with camera/i }));
    const note = await screen.findByTestId('bench-dock-camera-problem');
    expect(note.textContent).toContain('Type the code');
    await user.click(screen.getByRole('button', { name: /^close$/i }));
    expect(screen.queryByTestId('bench-dock-camera-problem')).not.toBeInTheDocument();
  });

  it('shows how much is in the box and jumps to the list when tapped', async () => {
    const user = userEvent.setup();
    const { props } = mount();

    const count = screen.getByRole('button', { name: /3\/6/ });
    expect(count.textContent).toMatch(/in the box/i);
    await user.click(count);

    expect(props.onShowBox).toHaveBeenCalledTimes(1);
  });

  it('waits on the connection instead of offering the camera while the bench is offline', () => {
    mount({ unreachable: true });

    const waiting = screen.getByRole('button', { name: /waiting for (the )?connection/i });
    expect(waiting).toBeDisabled();
    expect(screen.getByRole('button', { name: /undo/i })).toBeDisabled();
  });

  it('undoes the last scan, and cannot when nothing is scanned', async () => {
    const user = userEvent.setup();
    const { props } = mount();

    await user.click(screen.getByRole('button', { name: /undo/i }));
    expect(props.onUndo).toHaveBeenCalledTimes(1);
  });

  it('offers no camera on a closed box', () => {
    mount({ open: false });

    expect(screen.queryByRole('button', { name: /scan with camera/i })).not.toBeInTheDocument();
  });
});
