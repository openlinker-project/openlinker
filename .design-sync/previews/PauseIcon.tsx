// One of the package's icons. Icons draw in currentColor; size is in px (default 16).
import { PauseIcon } from '@openlinker/ui';

export const Sizes = () => (
  <span style={{ display: 'inline-flex', gap: 16, alignItems: 'center', color: 'var(--text-primary)' }}>
    <PauseIcon />
    <PauseIcon size={20} />
    <span style={{ color: 'var(--text-secondary)' }}><PauseIcon size={24} /></span>
  </span>
);
