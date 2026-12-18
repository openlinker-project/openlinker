// Ported from libs/ui/src/components/peek-button/peek-button.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { EditIcon, InfoIcon, PeekButton, TruckIcon } from '@openlinker/ui';


function Toggle() {
  const [open, setOpen] = useState(false);
  return (
    <PeekButton
      icon={open ? <InfoIcon /> : <TruckIcon />}
      iconKey={open ? 'info' : 'truck'}
      label="Shipping"
      open={open}
      onClick={() => setOpen((v) => !v)}
    />
  );
}

export const Closed = () => <PeekButton icon={<TruckIcon />} iconKey="truck" label="Shipping" />;
export const Open = () => <PeekButton icon={<TruckIcon />} iconKey="truck" label="Shipping" open />;
export const RevealEndSpin = () => <PeekButton icon={<EditIcon />} iconKey="edit" iconSwap="spin" reveal="end" label="Edit offer" />;
export const TouchSize = () => <PeekButton icon={<TruckIcon />} iconKey="truck" label="Shipping" touchSize />;
export const Interactive = () => <Toggle />;
