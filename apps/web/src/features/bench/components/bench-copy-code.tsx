/**
 * A code the packer may need to read out or paste, with a copy control (#4348)
 *
 * @module apps/web/src/features/bench/components
 */
import { useState, type ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { BenchIcon } from './bench-icons';

export function BenchCopyCode({ text }: { readonly text: string }): ReactElement {
  const copy = useMessages('bench').stage;
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="bench-copy"
      aria-label={interpolate(copy.copyAria, { text })}
      onClick={() => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
        setDone(true);
        window.setTimeout(() => {
          setDone(false);
        }, 1200);
      }}
    >
      <code title={text}>{text}</code>
      {done ? <BenchIcon.Check size={13} /> : <BenchIcon.Copy size={13} />}
    </button>
  );
}
