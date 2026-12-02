/**
 * useCopy - the one clipboard write + "copied" confirmation timer.
 *
 * Replaces the hand-rolled copy of this logic that lived in CopyableId,
 * EntityLabel, the bench copy button (now `CopyCode`) and the MCP token dialog. `navigator.clipboard`
 * is absent in an insecure context and can reject on a permission refusal, so
 * both are reported as `failed` instead of thrown.
 *
 * @module shared/hooks
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const COPY_CONFIRM_MS = 1200;

export interface UseCopyResult {
  readonly copied: boolean;
  readonly failed: boolean;
  readonly copy: () => void;
}

export function useCopy(value: string, confirmMs: number = COPY_CONFIRM_MS): UseCopyResult {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(() => {
    // Typed as possibly absent: `navigator.clipboard` is undefined outside a
    // secure context even though lib.dom declares it present.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (!clipboard) {
      setFailed(true);
      return;
    }
    void clipboard.writeText(value).then(
      () => {
        setFailed(false);
        setCopied(true);
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          setCopied(false);
          timer.current = null;
        }, confirmMs);
      },
      () => setFailed(true),
    );
  }, [value, confirmMs]);

  return { copied, failed, copy };
}
