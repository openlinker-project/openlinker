/**
 * Receive screen - small shared pieces (#4624 E3)
 *
 * Ported 1:1 from the RMA v2 mockup (`rma-shared.tsx`), so the DOM and class
 * names match it for the pixel-parity check.
 *
 * @module apps/web/src/features/returns/components/receive
 */
import { useCallback, type ReactElement } from 'react';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { useAuthenticatedImage } from '../../../../shared/hooks/use-authenticated-image';

/** A product picture served by the API proxy, or an empty square while there is none. */
export function Thumb({
  src,
  size = 40,
}: {
  src: string | null | undefined;
  size?: number;
}): ReactElement {
  const apiClient = useApiClient();
  const fetchImage = useCallback((path: string) => apiClient.requestBlob(path), [apiClient]);
  const image = useAuthenticatedImage(src ?? null, fetchImage);
  return image.status === 'ready' ? (
    <img
      className="rv-thumb"
      src={image.objectUrl}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      className="rv-thumb rv-thumb--empty"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

/** A choice set drawn as quiet tiles. Radio semantics, so arrows and Space work like a native group. */
export function Choice<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
  cols = 2,
  hideLegend,
  disabled,
}: {
  name: string;
  label: string;
  options: readonly { value: T; label: string; hint?: string }[];
  value: T | null;
  onChange: (v: T) => void;
  cols?: 1 | 2;
  hideLegend?: boolean;
  disabled?: boolean;
}): ReactElement {
  return (
    <fieldset className="rv-choice" data-cols={cols} disabled={disabled}>
      <legend className={hideLegend ? 'sr-only' : undefined}>{label}</legend>
      <div className="rv-choice__grid">
        {options.map((o) => (
          <label key={o.value} className="rv-opt" data-on={value === o.value || undefined}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            <span className="rv-opt__label">{o.label}</span>
            {o.hint ? <span className="rv-opt__hint">{o.hint}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Tick(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="m3.5 8.5 3 3 6-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Chevron({ dir }: { dir: 'left' | 'right' | 'down' }): ReactElement {
  const d = dir === 'left' ? 'M10 3 5 8l5 5' : dir === 'right' ? 'M6 3l5 5-5 5' : 'M4 6l4 4 4-4';
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
