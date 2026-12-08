/**
 * MotionPopover stories: an anchored panel driven by useAnchoredPopover, opening down and up.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button, MotionPopover, useAnchoredPopover } from '../../index';
import type { PopoverPlacement } from '../../index';

const meta: Meta = { title: 'Components/MotionPopover', component: MotionPopover, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

function Demo({ placement }: { placement: PopoverPlacement }) {
  const popover = useAnchoredPopover({ width: 260, placement });
  return (
    <div style={{ padding: placement === 'up' ? '200px 48px 48px' : '48px 48px 200px' }}>
      <button ref={popover.anchorRef} type="button" className="button button--secondary" aria-expanded={popover.open} onClick={popover.toggle}>
        Shipping details
      </button>
      <MotionPopover
        ref={popover.popoverRef}
        open={popover.open}
        position={popover.position}
        host={popover.host}
        placement={placement}
        width={260}
        title="InPost Paczkomat"
      >
        <p>Parcel locker KRA01M, ul. Floriańska 12, Kraków. Dispatch by 2026-12-04 16:00.</p>
        <Button tone="secondary" className="button--sm" onClick={popover.close}>
          Close
        </Button>
      </MotionPopover>
    </div>
  );
}

export const OpensDown: Story = { render: () => <Demo placement="down" /> };
export const OpensUp: Story = { render: () => <Demo placement="up" /> };
