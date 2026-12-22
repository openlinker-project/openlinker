/**
 * Automation icons (#4396)
 *
 * The pack bench's hand-drawn set, on one 24 grid with a 1.7 stroke and round
 * caps, copied from the design source so the automations surface matches it.
 * Local to this feature: the app has no shared icon set, and a dozen glyphs do
 * not justify inventing one.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement, ReactNode, SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number };

function glyph(paths: ReactNode): (props: IconProps) => ReactElement {
  return function Icon({ size = 16, ...rest }: IconProps): ReactElement {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        {...rest}
      >
        {paths}
      </svg>
    );
  };
}

export const AutoIcon = {
  Alert: glyph(
    <>
      <path d="M12 4 21 19.5H3z" />
      <path d="M12 10v4.5M12 17.4v.1" />
    </>,
  ),
  Back: glyph(<path d="M14.5 5.5 8 12l6.5 6.5M8.5 12H20" />),
  Box: glyph(<path d="M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10" />),
  Bolt: glyph(<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />),
  Check: glyph(<path d="M5 12.6l4.2 4.2L19 7.2" />),
  Chevron: glyph(<path d="M9 6l6 6-6 6" />),
  Clock: glyph(
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>,
  ),
  Info: glyph(
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8v.1" />
    </>,
  ),
  Label: glyph(
    <>
      <path d="M3.5 11.5V5A1.5 1.5 0 0 1 5 3.5h6.5l9 9-8 8z" />
      <circle cx="8.3" cy="8.3" r="1.2" />
    </>,
  ),
  Lock: glyph(
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>,
  ),
  Mail: glyph(
    <>
      <path d="M3.5 6.5h17v11h-17z" />
      <path d="m4 7 8 6 8-6" />
    </>,
  ),
  More: glyph(
    <>
      <circle cx="6" cy="12" r="1.3" />
      <circle cx="12" cy="12" r="1.3" />
      <circle cx="18" cy="12" r="1.3" />
    </>,
  ),
  Note: glyph(
    <>
      <path d="M5 4h14v12l-4 4H5z" />
      <path d="M15 20v-4h4M8.5 9h7M8.5 12.5h4" />
    </>,
  ),
  Pause: glyph(<path d="M9 5v14M15 5v14" />),
  Play: glyph(<path d="M8 5.5v13l10-6.5z" />),
  Plus: glyph(<path d="M12 5v14M5 12h14" />),
  Search: glyph(
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>,
  ),
  Send: glyph(<path d="M20.5 3.5 3.5 10.5l7 2.5 2.5 7z M20.5 3.5 10.5 13" />),
  Undo: glyph(
    <>
      <path d="M9 6.5 4.5 11 9 15.5" />
      <path d="M5 11h9a4.5 4.5 0 0 1 0 9h-3.5" />
    </>,
  ),
  X: glyph(<path d="M6 6l12 12M18 6 6 18" />),
};

/** The icon an action wears wherever it is listed. */
export function actionIcon(action: string): (props: IconProps) => ReactElement {
  switch (action) {
    case 'issue-sales-document':
      return AutoIcon.Note;
    case 'dispatch-shipment':
      return AutoIcon.Label;
    case 'relay-status-to-source':
      return AutoIcon.Send;
    case 'send-email':
      return AutoIcon.Mail;
    case 'place-hold':
      return AutoIcon.Pause;
    case 'release-hold':
      return AutoIcon.Undo;
    default:
      return AutoIcon.Bolt;
  }
}
