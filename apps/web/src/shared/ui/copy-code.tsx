/**
 * CopyCode
 *
 * A code a person may need to read out or paste (a tracking number), as one
 * button: the code, and a copy glyph that appears on hover or focus. It wears the
 * `bench-copy` look so the label card reads the same on the bench and on the order.
 *
 * @module apps/web/src/shared/ui
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { interpolate } from '../i18n/interpolate';
import { useMessages } from '../i18n/use-messages';

const COPIED_MS = 1200;

export function CopyCode({
  text,
  label,
}: {
  readonly text: string;
  /** What is shown, when shorter than what is copied (e.g. a middle-shortened order number). */
  readonly label?: string;
}): ReactElement {
  const common = useMessages('ui').common;
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <button
      type="button"
      className="bench-copy"
      aria-label={interpolate(done ? common.copiedId : common.copyId, { id: text })}
      onClick={() => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
        setDone(true);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          setDone(false);
        }, COPIED_MS);
      }}
    >
      <code title={text}>{label ?? text}</code>
      <svg
        viewBox="0 0 24 24"
        width={13}
        height={13}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {done ? (
          <path d="M5 12.6l4.2 4.2L19 7.2" />
        ) : (
          <>
            <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
            <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
          </>
        )}
      </svg>
    </button>
  );
}
