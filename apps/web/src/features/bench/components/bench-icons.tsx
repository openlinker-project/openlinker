/**
 * The pack bench's icon set (#4345)
 *
 * One 24 px grid, one 1.7 stroke, round caps - the hand-drawn set of the v7
 * mockup. Kept separate from `shared/ui/icons` (a 16 px grid for primitives):
 * the bench draws at 13-20 px next to dense text and needs the heavier stroke.
 * Decorative by default; the element holding one carries the accessible name.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function ui(paths: ReactElement | ReactElement[]) {
  return function Icon({ size = 20, className, ...rest }: IconProps): ReactElement {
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
        className={className}
        aria-hidden="true"
        focusable="false"
        {...rest}
      >
        {paths}
      </svg>
    );
  };
}

export const BenchIcon = {
  Scan: ui(<><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><path d="M7.5 12h9" /></>),
  Barcode: ui(<path d="M4.5 6v12M8 6v12M11 6v12M14.5 6v12M17 6v12M19.5 6v12" />),
  Pin: ui(<><path d="M12 21s6-5.3 6-10.2a6 6 0 1 0-12 0C6 15.7 12 21 12 21z" /><circle cx="12" cy="10.8" r="2.2" /></>),
  Box: ui(<><path d="M3.5 8 12 4l8.5 4v8.6L12 20.5l-8.5-3.9z" /><path d="M3.5 8 12 12l8.5-4M12 12v8.5" /></>),
  Check: ui(<path d="M5 12.6l4.2 4.2L19 7.2" />),
  Undo: ui(<><path d="M9 6.5 4.5 11 9 15.5" /><path d="M5 11h9a4.5 4.5 0 0 1 0 9h-3.5" /></>),
  Flag: ui(<path d="M6 21V4M6 5h11l-2.3 4L17 13H6" />),
  Printer: ui(<><path d="M7 9V4h10v5M7 17H5.5A1.5 1.5 0 0 1 4 15.5v-5A1.5 1.5 0 0 1 5.5 9h13a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17" /><path d="M7 14h10v6H7z" /></>),
  Clock: ui(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>),
  User: ui(<><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></>),
  Back: ui(<path d="M14.5 5.5 8 12l6.5 6.5M8.5 12H20" />),
  Copy: ui(<><rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></>),
  Camera: ui(<><path d="M4 8.6A1.6 1.6 0 0 1 5.6 7h2l1.3-2h6.2l1.3 2h2A1.6 1.6 0 0 1 20 8.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.4z" /><circle cx="12" cy="13" r="3.2" /></>),
  Layers: ui(<><path d="M12 4 3.5 8.5 12 13l8.5-4.5z" /><path d="M3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5" /></>),
  Chevron: ui(<path d="M9 6l6 6-6 6" />),
  Plus: ui(<path d="M12 5v14M5 12h14" />),
  Minus: ui(<path d="M5 12h14" />),
  Alert: ui(<><path d="M12 4 21 19.5H3z" /><path d="M12 10v4.5M12 17.4v.1" /></>),
  Lock: ui(<><rect x="5" y="10.5" width="14" height="9.5" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>),
  Label: ui(<><path d="M3.5 11.5V5A1.5 1.5 0 0 1 5 3.5h6.5l9 9-8 8z" /><circle cx="8.3" cy="8.3" r="1.2" /></>),
  Gift: ui(<><path d="M4 11h16v9H4zM3 7.5h18V11H3zM12 7.5V20" /><path d="M12 7.5C12 5 10.6 3.8 9.1 4.4S8 7.5 12 7.5zM12 7.5C12 5 13.4 3.8 14.9 4.4S16 7.5 12 7.5z" /></>),
  Bundle: ui(<path d="M4 4h7v7H4zM13 4h7v7h-7zM8.5 13h7v7h-7z" />),
  Pause: ui(<path d="M9 5v14M15 5v14" />),
  Split: ui(<path d="M12 4v5M12 9l-6 6v5M12 9l6 6v5" />),
  Volume: ui(<><path d="M4 10h3l5-4v12l-5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" /></>),
  Keyboard: ui(<><rect x="3" y="6.5" width="18" height="11" rx="2.5" /><path d="M7 10.5h.01M10.5 10.5h.01M14 10.5h.01M17 10.5h.01M8 14h8" /></>),
  Scale: ui(<><path d="M5 8.5h14l1.5 11h-17z" /><path d="M9 8.5a3 3 0 0 1 6 0M12 12v3" /></>),
  Search: ui(<><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></>),
  X: ui(<path d="M6 6l12 12M18 6 6 18" />),
  Info: ui(<><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8v.1" /></>),
  Note: ui(<><path d="M5 4h14v12l-4 4H5z" /><path d="M15 20v-4h4M8.5 9h7M8.5 12.5h4" /></>),
  More: ui(<><circle cx="6" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="18" cy="12" r="1.3" /></>),
  Bolt: ui(<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />),
  Mail: ui(<><path d="M3.5 6.5h17v11h-17z" /><path d="m4 7 8 6 8-6" /></>),
  Play: ui(<path d="M8 5.5v13l10-6.5z" />),
  Send: ui(<path d="M20.5 3.5 3.5 10.5l7 2.5 2.5 7z M20.5 3.5 10.5 13" />),
  Trash: ui(<><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" /></>),
  Clone: ui(<><path d="M8.5 8.5h11v11h-11z" /><path d="M15.5 8.5v-4h-11v11h4" /></>),
  Truck: ui(<><path d="M3 6.5h11v9H3zM14 9.5h3.5l3 3v3H14z" /><circle cx="7.5" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></>),
  Cancel: ui(<><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>),
  Edit: ui(<path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z M14.5 6.5l3 3" />),
  Sliders: ui(<path d="M5 6h6M15 6h4M5 12h2M11 12h8M5 18h9M18 18h1" />),
  Dot: ui(<circle cx="12" cy="12" r="3" />),
  Wifi: ui(<path d="M3.5 9.5a12 12 0 0 1 17 0M6.5 13a8 8 0 0 1 11 0M9.5 16.5a4 4 0 0 1 5 0M12 20v.1" />),
};
