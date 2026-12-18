// Ported from libs/ui/src/components/bare-icon-button/bare-icon-button.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { BareIconButton } from '@openlinker/ui';


const row: CSSProperties = { display: 'flex', gap: 12, alignItems: 'center' };
const noop = () => {};

export const Sizes = () => (
    <div style={row}>
      <BareIconButton label="Remove tag Allegro" size="xs" onClick={noop} />
      <BareIconButton label="Remove filter Status" size="sm" onClick={noop} />
    </div>
  );
export const Disabled = () => <BareIconButton label="Remove tag" disabled />;
