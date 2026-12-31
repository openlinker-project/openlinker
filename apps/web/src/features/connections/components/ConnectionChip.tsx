/**
 * ConnectionChip — a connection's channel as one clickable chip (#3670).
 *
 * Before this, a list showed a non-clickable `.channel-pill` beside a separate,
 * usually truncated name link: the large recognisable element did nothing and
 * the clickable one was a fragment. The chip is now the link.
 *
 * At rest it shows the connection name the operator chose (`e-box`) and the
 * integration (`Shoper`) slides out to the right on hover or keyboard focus
 * (#4232). It carries no sandbox mark (#4564): the environment belongs to the
 * connection, so its own page shows it, and repeating it on every row of a list
 * pushed the name off. A surface that already
 * prints the name beside the chip (the Insights health tables) passes
 * `lead="platform"` to keep the platform on the face instead.
 * The slide-out is absolutely positioned so the row never reflows, and on a
 * device with no hover it is rendered statically instead, because a name that
 * only appears on hover would otherwise never appear there at all.
 *
 * System / Unknown / self-page are decided by `resolveConnectionLinkTarget`,
 * the same resolver `ConnectionEntityLabel` renders from, so the chip and the
 * name link cannot drift apart.
 *
 * A bench-only session (a packer) has no dashboard to open, so for it every chip
 * renders as the static face whatever the host asked for (#4340): no link, no
 * slide-out, nothing focusable. Decided here once so no host can forget it.
 *
 * The dot carries the colour of the sales space the connection belongs to (#4667), and
 * the sales space's name slides up from behind the chip. A touch screen has no hover, so
 * there the first tap slides the names out and the second one follows the link.
 *
 * @module features/connections/components
 */
import { interpolate, useMessages } from '../../../shared/i18n';
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
} from 'react';
import { Link, useLocation } from 'react-router-dom';
import { resolveSessionSurface } from '../../../shared/auth/session-surface';
import { SessionContext } from '../../../shared/auth/session-provider';
import { useSalesSpaceTag } from '../lib/sales-space-tags';
import { resolveConnectionLinkTarget } from '../lib/connection-link-target';

export interface ConnectionChipChannel {
  /** Drives the dot's hue via `data-channel`; an unknown value renders the neutral hue. */
  platformType: string | null | undefined;
  /** Registry-resolved display name of the platform. Without one, the chip shows the name. */
  label: string | null | undefined;
  /**
   * Registry-declared compact label for the face (`resolvePlatformShortLabel`);
   * falls back to `label`. The full `label` stays in the tooltip and accessible name.
   */
  shortLabel?: string | null;
}

export interface ConnectionChipProps {
  connectionId: string;
  /** `null` = the page looked and the connection is unknown. */
  name: string | null;
  loading?: boolean;
  channel: ConnectionChipChannel;
  /**
   * What the face leads with. `name` (default) shows the connection name and
   * slides the integration out; `platform` is the pre-#4232 layout, for a
   * surface that already prints the name next to the chip and would otherwise
   * show it twice.
   */
  lead?: 'name' | 'platform';
  /**
   * Renders the face alone, as a plain element: no link, nothing that slides
   * out on hover or focus, and the same width at rest and under the pointer.
   * For a host that is itself the control (a tab) and so cannot nest a link.
   */
  static?: boolean;
  /**
   * Shows the integration beside the name at all times, as the chip looks when
   * hovered, with no link and no motion. For the header of a page that is
   * itself about this connection, where there is nowhere to go and nothing to reveal.
   */
  expanded?: boolean;
  /** Link to this path instead of the connection's detail page (a host's own view of it). */
  to?: string;
  /** Called when a linked chip is followed, before the navigation. */
  onNavigate?: () => void;
  /** Accessible name of a linked chip; defaults to "name, platform". */
  linkLabel?: string;
  className?: string;
  /**
   * Lay the slide-out on the viewport instead of inside the chip. For a chip
   * inside a container that clips its overflow (a collapsing card), where the
   * absolutely positioned slide-out is cut off. It opens to the right, or to
   * the left when the right edge of the screen would cut it.
   */
  floatReveal?: boolean;
}

/** Places the floating slide-out beside the face, on whichever side fits the screen. */
function placeFloatingReveal(chip: HTMLElement): void {
  const face = chip.querySelector<HTMLElement>('.connection-chip__face');
  const reveal = chip.querySelector<HTMLElement>('.connection-chip__reveal');
  if (!face || !reveal) return;
  const rect = face.getBoundingClientRect();
  const overlap = 12;
  const margin = 8;
  // Measured in its right-hand shape, then again once the side (and with it the padding) is set.
  chip.dataset.side = 'right';
  const fitsRight = rect.right - overlap + reveal.getBoundingClientRect().width <= window.innerWidth - margin;
  // Opening leftward slid over whatever sits before the chip (a card title), so a chip
  // with no room on the right drops its name below itself, right-aligned to the face.
  chip.dataset.side = fitsRight ? 'right' : 'below';
  const x = fitsRight ? rect.right - overlap : Math.max(margin, rect.right - reveal.getBoundingClientRect().width);
  const y = fitsRight ? rect.top : rect.bottom + 4;
  // `x`/`y` are screen pixels, but `left`/`top` land in the reveal's containing block and in
  // its zoomed CSS pixels (the app's text-size zoom), so place at the origin first and offset
  // from where that actually lands.
  chip.style.setProperty('--reveal-x', '0px');
  chip.style.setProperty('--reveal-y', '0px');
  const origin = reveal.getBoundingClientRect();
  const zoom = reveal.currentCSSZoom || 1;
  chip.style.setProperty('--reveal-x', `${(x - origin.left) / zoom}px`);
  chip.style.setProperty('--reveal-y', `${(y - origin.top) / zoom}px`);
}

export function ConnectionChip({
  connectionId,
  name,
  loading = false,
  channel,
  lead = 'name',
  static: staticProp = false,
  expanded = false,
  to,
  onNavigate,
  linkLabel,
  className = '',
  floatReveal = false,
}: ConnectionChipProps): ReactElement {
  const copy = useMessages('connections').connectionChip;
  const salesSpace = useSalesSpaceTag(connectionId);
  const [names, setNames] = useState<'shut' | 'beside' | 'below'>('shut');
  const touched = useRef(false);
  const root = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (names === 'shut') return undefined;
    const away = (event: Event): void => {
      if (!root.current?.contains(event.target as Node)) setNames('shut');
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [names]);
  // Read without `useSession` so a host rendered outside a provider (a unit test) keeps today's chip.
  const sessionContext = useContext(SessionContext);
  const staticFace =
    staticProp ||
    (sessionContext !== null &&
      resolveSessionSurface(sessionContext.isReady, sessionContext.session) === 'bench-only');
  const location = useLocation();
  const target = resolveConnectionLinkTarget({
    connectionId,
    name,
    loading,
    pathname: location.pathname,
  });
  const { unknown, text: nameText } = target;
  const linked =
    !staticFace && !expanded && (to !== undefined ? !target.system && !target.loading && !unknown : target.linked);

  const label = channel.label || null;
  const shortPlatform = channel.shortLabel || label;
  const faceLabel = label ? shortPlatform : null;

  // System and an unresolved connection carry the resolver's own tooltip (the
  // latter its raw id, for a support ticket); otherwise name and full platform.
  const title =
    target.title ??
    (target.displayName && label
      ? interpolate(copy.title, { name: target.displayName, platform: label })
      : target.displayName || label || undefined);

  // Without a platform label there is nothing to slide out: the name is the
  // face whichever way the chip leads.
  const nameFirst = lead === 'name' && faceLabel !== null;

  // A linked chip that slides its platform out already says on hover what the title would,
  // so the native tooltip would only stack a second hover UI on top of it. The resolver's
  // own title (System, an unresolved id) is kept: no slide-out carries that.
  const hasReveal = linked && faceLabel !== null;
  const nativeTitle = hasReveal && target.title === undefined ? undefined : title;

  const classes = [
    'connection-chip',
    nameFirst ? 'connection-chip--name-first' : null,
    linked ? 'connection-chip--link' : null,
    label ? null : 'connection-chip--name-only',
    unknown ? 'connection-chip--unknown' : null,
    staticFace && !expanded ? 'connection-chip--static' : null,
    expanded && nameFirst ? 'connection-chip--expanded' : null,
    floatReveal ? 'connection-chip--float' : null,
    salesSpace ? 'connection-chip--sales-space' : null,
    names !== 'shut' ? 'is-open' : null,
    names === 'below' ? 'is-below' : null,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const nameNode = (
    <span className="connection-chip__name" aria-busy={target.loading ? true : undefined}>
      {nameText}
    </span>
  );

  const chevron = linked ? (
    <svg className="connection-chip__chevron" viewBox="0 0 8 8" aria-hidden="true" focusable="false">
      <path d="M2.5 1.25 5.25 4 2.5 6.75" />
    </svg>
  ) : null;

  const body = staticFace && !(expanded && nameFirst) ? (
    <span className="connection-chip__face">
      <span className="connection-chip__dot" aria-hidden="true" />
      <span className="connection-chip__label" aria-busy={target.loading ? true : undefined}>
        {nameText}
      </span>
    </span>
  ) : nameFirst ? (
    <>
      <span className="connection-chip__face">
        <span className="connection-chip__dot" aria-hidden="true" />
        <span className="connection-chip__label" aria-busy={target.loading ? true : undefined}>
          {nameText}
        </span>
      </span>
      {/* The integration is always in the DOM - only its visibility is animated -
          so the link's text, and a screen reader's reading of it, never depend on hover. */}
      <span className="connection-chip__reveal">
        <span className="connection-chip__name">{shortPlatform}</span>
        {chevron}
      </span>
    </>
  ) : faceLabel ? (
    <>
      <span className="connection-chip__face">
        <span className="connection-chip__dot" aria-hidden="true" />
        <span className="connection-chip__platform">{faceLabel}</span>
      </span>
      {/* The name is always in the DOM - only its visibility is animated - so the
          link's text, and a screen reader's reading of it, never depend on hover. */}
      <span className="connection-chip__reveal">
        {nameNode}
        {chevron}
      </span>
    </>
  ) : (
    <span className="connection-chip__face">
      <span className="connection-chip__dot" aria-hidden="true" />
      {nameNode}
      {chevron}
    </span>
  );

  const onFloatEnter = (e: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>): void =>
    placeFloatingReveal(e.currentTarget);

  if (!linked) {
    return (
      <span
        className={classes}
        style={salesSpace?.style}
        data-channel={channel.platformType ?? undefined}
        title={salesSpace && title ? interpolate(copy.titleWithSalesSpace, { title, salesSpace: salesSpace.name }) : title}
      >
        {body}
      </span>
    );
  }

  const onTap = (event: MouseEvent): void => {
    if (salesSpace && hasReveal && touched.current && names === 'shut') {
      event.preventDefault();
      event.stopPropagation();
      const reveal = root.current?.querySelector('.connection-chip__reveal');
      const right = reveal?.getBoundingClientRect().right ?? 0;
      setNames(right > window.innerWidth - 8 ? 'below' : 'beside');
      return;
    }
    onNavigate?.();
  };
  const spokenName = salesSpace ? `${salesSpace.name}, ${nameText}` : nameText;

  return (
    <Link
      ref={root}
      to={to ?? target.targetPath}
      onPointerDown={(event) => {
        touched.current = event.pointerType === 'touch';
      }}
      onClick={onTap}
      className={classes}
      style={salesSpace?.style}
      data-channel={channel.platformType ?? undefined}
      title={nativeTitle}
      onPointerEnter={floatReveal ? onFloatEnter : undefined}
      onFocus={floatReveal ? onFloatEnter : undefined}
      // Face and slide-out are adjacent inline boxes, so the computed name would
      // run them together ("e-boxShoper"). Name first: it is what tells two rows
      // apart.
      aria-label={
        linkLabel ??
        (label ? interpolate(copy.ariaLabel, { name: spokenName, platform: label }) : undefined)
      }
    >
      {salesSpace && hasReveal && (
        <span className="connection-chip__tab" aria-hidden="true">
          <span>{salesSpace.name}</span>
        </span>
      )}
      {body}
    </Link>
  );
}
