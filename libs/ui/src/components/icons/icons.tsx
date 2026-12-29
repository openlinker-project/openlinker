/**
 * Icons
 *
 * The few glyphs the shared primitives draw themselves. The project has no icon
 * library: each icon is a small inline SVG on a 16 px grid that takes its colour
 * from `currentColor`, the way `BuyerNoteIcon` and the density toggle already
 * do. Decorative by default (`aria-hidden`); the element that holds one carries
 * the accessible name.
 *
 * @module shared/ui
 */
import type { ReactElement } from 'react';

export interface IconProps {
  size?: number;
  className?: string;
}

function Glyph({
  size = 16,
  className,
  children,
}: IconProps & { children: ReactElement | ReactElement[] }): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** A triangle with an exclamation mark: something to read before going on. */
export function WarningIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M8 2.2 14.2 13H1.8z" />
      <path d="M8 6.4v3" />
      <path d="M8 11.3v.1" />
    </Glyph>
  );
}

/**
 * An octagon with an exclamation mark: something that stops the action. A
 * different shape from the warning triangle, so an error and a warning stay
 * apart even without their colours.
 */
export function ErrorIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M5.5 1.8h5l3.7 3.7v5l-3.7 3.7h-5l-3.7-3.7v-5z" />
      <path d="M8 4.9v3.6" />
      <path d="M8 11v.1" />
    </Glyph>
  );
}

/** A circle with an "i": background information. */
export function InfoIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.2v3.6" />
      <path d="M8 4.9v.1" />
    </Glyph>
  );
}

/** A dashed ring with a dash through it: left out here on purpose, nothing went wrong. */
export function SkippedIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.1" />
      <path d="M5.5 8h5" />
    </Glyph>
  );
}

/** A play mark in a circle: check this against real orders, nothing is issued. */
export function TestRunIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.8 5.6 10.4 8l-3.6 2.4z" />
    </Glyph>
  );
}

/** A bin: remove for good. */
export function TrashIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M2.8 4.3h10.4" />
      <path d="M6.3 4.3V2.8h3.4v1.5" />
      <path d="M4 4.3l.7 8.9h6.6l.7-8.9" />
      <path d="M6.7 6.9v3.8M9.3 6.9v3.8" />
    </Glyph>
  );
}

/** A power mark: switch something on. */
export function EnableIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M8 2.2v5" />
      <path d="M4.6 4.2a5 5 0 1 0 6.8 0" />
    </Glyph>
  );
}

/** A globe: every country that has no settings of its own. */
export function RestOfWorldIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8h12" />
      <path d="M8 2c1.7 1.7 2.5 3.7 2.5 6S9.7 12.3 8 14C6.3 12.3 5.5 10.3 5.5 8S6.3 3.7 8 2z" />
    </Glyph>
  );
}

/** A right-pointing chevron: a disclosure that opens downward when rotated. */
export function ChevronRightIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </Glyph>
  );
}

/** Three dots: more actions. */
export function MoreIcon(props: IconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="3.5" cy="8" r="0.6" />
      <circle cx="8" cy="8" r="0.6" />
      <circle cx="12.5" cy="8" r="0.6" />
    </Glyph>
  );
}

function Glyph24({ size = 16, className, children }: IconProps & { children: ReactElement | ReactElement[] }): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** A price tag: a shipping label. */
export function LabelTagIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M3.5 11.5V5A1.5 1.5 0 0 1 5 3.5h6.5l9 9-8 8z" />
      <circle cx="8.3" cy="8.3" r="1.2" />
    </Glyph24>
  );
}

/** A note with a folded corner: a sales document. */
export function NoteIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M5 4h14v12l-4 4H5z" />
      <path d="M15 20v-4h4M8.5 9h7M8.5 12.5h4" />
    </Glyph24>
  );
}

/** A printer: print a document or a label. */
export function PrinterIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M7 9V4h10v5M7 17H5.5A1.5 1.5 0 0 1 4 15.5v-5A1.5 1.5 0 0 1 5.5 9h13a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17" />
      <path d="M7 14h10v6H7z" />
    </Glyph24>
  );
}

/** A delivery truck: handed to the courier. */
export function TruckIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M3 6.5h11v9H3zM14 9.5h3.5l3 3v3H14z" />
      <circle cx="7.5" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </Glyph24>
  );
}

/** A pencil: change something (size, dimensions). */
export function EditIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z" />
      <path d="M14.5 6.5l3 3" />
    </Glyph24>
  );
}

/** A plug: try the connection. */
export function PlugIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M9 3v5M15 3v5" />
      <path d="M6 8h12v3a6 6 0 0 1-12 0z" />
      <path d="M12 17v4" />
    </Glyph24>
  );
}

/** Two curved arrows: run a sync. */
export function SyncIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M20 11a8 8 0 0 0-14.6-4.5M4 13a8 8 0 0 0 14.6 4.5" />
      <path d="M5 3v4h4M19 21v-4h-4" />
    </Glyph24>
  );
}

/** Two bars: pause something. */
export function PauseIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M9 5v14" />
      <path d="M15 5v14" />
    </Glyph24>
  );
}

/** A triangle: start something again. */
export function PlayIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M7 5v14l11-7z" />
    </Glyph24>
  );
}

/** A box with a lid: put something away. */
export function ArchiveIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v10h14V9M10 13h4" />
    </Glyph24>
  );
}

/** A bolt: the shop pushes changes as they happen. */
export function BoltIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M13 3 5 14h6l-1 7 8-11h-6z" />
    </Glyph24>
  );
}

/** A key: a stored credential such as an API token. */
export function KeyIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 9-9M17 6l3 3M15 8l2 2" />
    </Glyph24>
  );
}

/** An open eye: show a hidden value. */
export function EyeIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </Glyph24>
  );
}

/** A struck-through eye: hide a value shown in the clear. */
export function EyeOffIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.9M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </Glyph24>
  );
}

/** A check mark: something finished as intended. */
export function CheckIcon(props: IconProps): ReactElement {
  return (
    <Glyph24 {...props}>
      <path d="m5 12 5 5 9-10" />
    </Glyph24>
  );
}
