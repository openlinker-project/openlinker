// Ported from libs/ui/src/components/switch/switch.stories.tsx (the design book) for design-sync.
import { useState } from 'react';
import { Switch } from '@openlinker/ui';


const Render = ({ initial, label }: { initial: boolean; label?: string }) => {
  const [checked, setChecked] = useState(initial);
  return <Switch checked={checked} onCheckedChange={setChecked} label={label} aria-label={label ? undefined : 'Stock write-back'} />;
};

const noop = () => {};
export const On = () => <Render initial label="Write stock back to WooCommerce" />;
export const Off = () => <Render initial={false} label="Write stock back to WooCommerce" />;
export const NoLabel = () => <Render initial />;
export const Disabled = () => <Switch checked onCheckedChange={noop} disabled label="Deletion audit (always on)" />;
