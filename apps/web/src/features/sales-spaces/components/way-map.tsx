/**
 * Way Map
 *
 * The way of an order, drawn: sales accounts, OpenLinker, and what serves them.
 * Clicking an account draws the way of its order once and leaves it on. The
 * lines are measured from the cards; the timing of the drawing is CSS alone.
 *
 * @module features/sales-spaces/components
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';
import { interpolate } from '../../../shared/i18n';
import { useOmsRoutingState } from '../../fulfillment-authority';
import type { SetupPlanItem } from '../api/sales-spaces.types';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { CheckAnswer } from '../hooks/use-connection-check';
import {
  CELLS,
  activityOf,
  channelsOf,
  helpersOf,
  inPlace,
  isBroken,
  itemName,
  missingPlaces,
  waitingItems,
  type Account,
  type Cell,
  type Place,
} from '../lib/sales-space-view';
import { mapLines, type Box, type MapLine } from '../lib/map-lines';
import { cx, OpenLinkerSign, PlatformMark } from './bits';
import { useSalesSpacesPage } from './sales-spaces-page-context';
import { PackingCard } from './packing';
import { Pile } from './pile';

/** The first line runs at once; each helper after it, in turn. */
const PACKING = 'packing';
const PACKING_MS = 300;
const FIRST_HELPER_MS = 500;
const NEXT_HELPER_MS = 420;

/** A broken or switched-off account is never hidden in a pile. */
function pilesOf(list: readonly Account[]): Account[][] {
  const limit = list.length > 6 ? 2 : 3;
  const working = new Map<string, number>();
  for (const a of list) {
    if (a.live === 'ok') working.set(a.platformType, (working.get(a.platformType) ?? 0) + 1);
  }
  const out: Account[][] = [];
  const pile = new Map<string, Account[]>();
  for (const a of list) {
    const many = a.live === 'ok' && (working.get(a.platformType) ?? 0) > limit;
    const open = many ? pile.get(a.platformType) : undefined;
    if (open) {
      open.push(a);
      continue;
    }
    const next = [a];
    if (many) pile.set(a.platformType, next);
    out.push(next);
  }
  return out;
}

type Side = 'in' | 'out';

export interface WayMapProps {
  /** The place the guide is asking about. */
  lead?: Place;
  /** The item being connected now. */
  connectingId?: string;
}

export function WayMap({ lead, connectingId }: WayMapProps): ReactElement {
  const page = useSalesSpacesPage();
  const { salesSpace, list, selected, platforms } = page;
  const { copy, plural, when, platformName, count, issues } = useSalesSpaceCopy();
  const box = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<MapLine[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hot, setHot] = useState<string | null>(null);

  const channels = channelsOf(list).sort(
    (a, b) =>
      Number(isBroken(b)) - Number(isBroken(a)) ||
      Number(a.live === 'off') - Number(b.live === 'off') ||
      Number(a.places.includes('products')) - Number(b.places.includes('products'))
  );
  const helpers = new Map(channels.map((a) => [a.id, helpersOf(a)]));
  const used = new Set([...helpers.values()].flat());
  const missing = missingPlaces(salesSpace, page.accounts);
  const waiting = waitingItems(salesSpace);
  const columns = CELLS.map((cell) => ({ cell, piles: pilesOf(inPlace(list, cell)) }));
  const channelPiles = pilesOf(channels);

  // A line leads to the pile when the account lies in one.
  const pileOf = new Map<string, string>();
  for (const pile of channelPiles) {
    if (pile.length > 1) for (const a of pile) pileOf.set(a.id, `pile-${a.platformType}`);
  }
  for (const { cell, piles } of columns) {
    for (const pile of piles) {
      if (pile.length > 1)
        for (const a of pile) pileOf.set(`${cell}:${a.id}`, `pile-${cell}-${a.platformType}`);
    }
  }
  const laneOf = (key: string): string => pileOf.get(key) ?? key;

  const focus = selected ?? hot;
  const lit = new Set<string>();
  if (focus) {
    lit.add(focus);
    for (const key of helpers.get(focus) ?? []) lit.add(key);
    for (const [id, keys] of helpers) if (keys.includes(focus)) lit.add(id);
    for (const key of [...lit]) lit.add(laneOf(key));
  }
  const packsHere = useOmsRoutingState() === 'on';
  if (packsHere && focus) lit.add(PACKING);
  const isDim = (key: string): boolean => selected !== undefined && !lit.has(key);

  // The way of one order: the account first, then each helper in turn.
  const chosen = channels.find((a) => a.id === selected && a.live === 'ok');
  const chosenHelpers = chosen ? helpers.get(chosen.id) ?? [] : [];
  const legs = CELLS.filter((cell) => chosenHelpers.some((key) => key.startsWith(`${cell}:`)));
  const turn = new Map<string, number>();
  if (chosen) turn.set(laneOf(chosen.id), 0);
  if (chosen && packsHere) turn.set(PACKING, PACKING_MS);
  for (const key of chosenHelpers) {
    turn.set(
      laneOf(key),
      FIRST_HELPER_MS + NEXT_HELPER_MS * legs.indexOf(key.split(':')[0] as Cell)
    );
  }
  const run = chosen ? `${chosen.id}|${chosenHelpers.join()}` : '';
  const at = (key: string): CSSProperties => ({ '--t': `${turn.get(key)}ms` }) as CSSProperties;
  const frame = (key: string): ReactNode =>
    (turn.get(key) ?? 0) > 0 && (
      <i key={run} className="m-frame" style={at(key)} aria-hidden="true" />
    );

  const measure = useCallback((): void => {
    const root = box.current;
    const hub = root?.querySelector('.m-hub');
    if (!root || !hub) return;
    const frameRect = root.getBoundingClientRect();
    const zoom = frameRect.width / root.offsetWidth || 1;
    const spot = (el: Element): Box => {
      const b = el.getBoundingClientRect();
      return {
        x: (b.left - frameRect.left) / zoom,
        y: (b.top - frameRect.top) / zoom,
        r: (b.right - frameRect.left) / zoom,
        h: b.height / zoom,
      };
    };
    const cards = (side: Side): Array<{ id: string; box: Box }> =>
      [...root.querySelectorAll<HTMLElement>(`[data-${side}]`)].map((el) => ({
        id: el.dataset[side] ?? '',
        box: spot(el),
      }));
    const up = root.querySelector('[data-up]');
    const next = mapLines({
      width: root.offsetWidth,
      hub: spot(hub),
      ins: cards('in'),
      outs: cards('out'),
      up: up ? { id: PACKING, box: spot(up) } : undefined,
    });
    setLines((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    setSize((old) =>
      old.width === root.offsetWidth && old.height === root.offsetHeight
        ? old
        : { width: root.offsetWidth, height: root.offsetHeight }
    );
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(box.current);
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [measure]);

  /** How a line looks, from the card it leads to. */
  const looks = new Map<string, { cut?: boolean; soft?: boolean; platformType?: string }>();
  looks.set(PACKING, { soft: !packsHere });

  /* What the check says about an account, in place of its usual line. */
  const checking = page.check.salesSpaceId === salesSpace.id && salesSpace.plan.guide;
  const asked = (a: Account): boolean => checking && page.check.asking.includes(a.id);
  const answerOf = (a: Account): CheckAnswer | undefined =>
    checking ? page.check.answers[a.id] : undefined;
  const told = (a: Account, note: string): string => {
    if (asked(a)) return copy.map.checking;
    const answer = answerOf(a);
    if (answer === undefined || answer === 'refused') return note;
    return { ok: copy.map.responds, silent: copy.map.silent, untested: copy.map.untested }[answer];
  };

  /** Lights the account's way and slides its card out. */
  const open = (a: Account, key: string): void => {
    page.select(key);
    page.showDetails(a.id);
  };

  const card = (a: Account, key: string, side: Side, note: string): ReactElement => {
    const broken = isBroken(a);
    const soft = a.live === 'off' || (side === 'out' && !used.has(key));
    looks.set(key, { cut: broken, soft, platformType: side === 'in' ? a.platformType : undefined });
    const state = broken
      ? a.live === 'login'
        ? copy.map.loginAgain
        : copy.map.fixData
      : a.live === 'off'
        ? copy.map.off
        : told(a, note);
    return (
      <button
        key={key}
        type="button"
        className={cx(
          'm-node',
          broken && 'is-bad',
          soft && 'is-soft',
          isDim(key) && 'is-dim',
          selected === key && 'is-on',
          asked(a) && 'is-asked',
          answerOf(a) === 'ok' && 'is-ok',
          page.born === a.id && 'is-born'
        )}
        data-a={a.id}
        data-p={a.platformType}
        {...{ [`data-${side}`]: key }}
        aria-pressed={selected === key}
        onClick={() => open(a, key)}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') setHot(key);
        }}
        onPointerLeave={() => setHot(null)}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) setHot(key);
        }}
        onBlur={() => setHot(null)}
      >
        {frame(key)}
        <PlatformMark platformType={a.platformType} big />
        <span>
          <b>{a.name}</b>
          <small>{state}</small>
        </span>
      </button>
    );
  };

  /** The front card, how many lie under it, and everybody after a click. */
  const pile = (
    group: readonly Account[],
    key: string,
    side: Side,
    keyOf: (a: Account) => string,
    note: (a: Account) => string
  ): ReactElement => {
    const { platformType } = group[0];
    const on = group.find((a) => keyOf(a) === selected);
    const busy = on ?? (side === 'out' && focus ? group.find((a) => lit.has(keyOf(a))) : undefined);
    const front = busy ?? group.find((a) => used.has(keyOf(a))) ?? group[0];
    const sum = activityOf(group);
    looks.set(key, {
      platformType: side === 'in' ? platformType : undefined,
      soft: side === 'out' && !group.some((a) => used.has(keyOf(a))),
    });
    return (
      <Pile
        key={key}
        title={interpolate(copy.map.pileTitle, {
          platform: platformName(platformType),
          count: count(group.length),
        })}
        rows={group.map((a) => ({
          id: a.id,
          platformType,
          name: a.name,
          note: note(a),
          on: a === on,
          go: () => open(a, keyOf(a)),
        }))}
        className={cx(
          isDim(key) && 'is-dim',
          on && 'is-on',
          group.some((a) => a.id === page.born) && 'is-born'
        )}
        data={{ 'data-p': platformType, [`data-${side}`]: key }}
      >
        {frame(key)}
        <PlatformMark platformType={platformType} big />
        <span>
          <b>
            {busy ? front.name : plural(group.length - 1, copy.map.andOthers, { name: front.name })}
          </b>
          <small>
            {!busy && side === 'in' && sum.today > 0 && sum.lastAt
              ? interpolate(copy.map.sumTodayLast, { n: sum.today, at: when(sum.lastAt) })
              : told(front, note(front))}
          </small>
        </span>
      </Pile>
    );
  };
  const cards = (
    piles: readonly Account[][],
    side: Side,
    prefix: string,
    keyOf: (a: Account) => string,
    note: (a: Account) => string
  ): ReactElement[] =>
    piles.map((group) =>
      group.length > 1
        ? pile(group, `pile-${prefix}${group[0].platformType}`, side, keyOf, note)
        : card(group[0], keyOf(group[0]), side, note(group[0]))
    );

  /** Ticked, not connected yet. */
  const planned = (place: Place, side: Side): ReactElement[] => {
    const groups = new Map<string, SetupPlanItem[]>();
    for (const item of waiting) {
      if (!item.roles.includes(place)) continue;
      groups.set(item.platformType, [...(groups.get(item.platformType) ?? []), item]);
    }
    return [...groups].map(([platformType, items]) => {
      const now = items.find((item) => item.id === connectingId);
      const key = `plan-${place}-${platformType}`;
      const note = now ? copy.map.connectingNow : copy.map.toConnect;
      const data = { 'data-p': platformType, [`data-${side}`]: key };
      const inside = (
        <>
          <PlatformMark platformType={platformType} big />
          <span>
            <b>
              {items.length > 1 && !now
                ? platformName(platformType)
                : itemName(salesSpace, now ?? items[0], platforms)}
            </b>
            <small>{note}</small>
          </span>
        </>
      );
      looks.set(key, { soft: true, platformType: side === 'in' ? platformType : undefined });
      if (items.length > 1) {
        return (
          <Pile
            key={key}
            title={interpolate(copy.map.pileToConnect, { platform: platformName(platformType) })}
            rows={items.map((item) => ({
              id: item.id,
              platformType,
              name: itemName(salesSpace, item, platforms),
              note: item === now ? copy.map.connectingNow : copy.map.toConnect,
              on: item === now,
              go: () => page.connect(item),
            }))}
            className={cx('m-plan', now && 'is-open')}
            data={data}
          >
            {inside}
          </Pile>
        );
      }
      return (
        <button
          key={key}
          type="button"
          className={cx('m-node m-plan', now && 'is-open')}
          disabled={now !== undefined || !page.canAdd}
          onClick={() => page.connect(items[0])}
          {...data}
        >
          {inside}
        </button>
      );
    });
  };

  /** A place with nothing in it. */
  const empty = (place: Place, side: Side): ReactElement => {
    const words = copy.places[place];
    const key = `ghost-${place}`;
    const leads = lead === place;
    looks.set(key, { soft: true });
    return (
      <button
        key={key}
        type="button"
        className={cx('m-node m-ghost', leads && 'is-lead')}
        {...{ [`data-${side}`]: key }}
        disabled={!page.canAdd}
        onClick={() => page.add(place)}
      >
        <i aria-hidden="true">+</i>
        <span>
          <b>{words.pick}</b>
          <small>
            {salesSpace.skipped.includes(place)
              ? words.skipped
              : leads
                ? copy.map.chooseAbove
                : copy.map.later}
          </small>
        </span>
      </button>
    );
  };
  const plus = (place: Place): ReactNode =>
    page.canAdd && (
      <button
        type="button"
        className="m-plus"
        aria-label={`${copy.places[place].title}: ${copy.places[place].pick}`}
        onClick={() => page.add(place)}
      >
        {copy.map.add}
      </button>
    );
  const group = (place: Place, side: Side, own: ReactElement[], filled: boolean): ReactElement => {
    const plans = planned(place, side);
    const any = filled || plans.length > 0;
    return (
      <div key={place} className="m-group">
        <header>
          <h3>{copy.places[place].title}</h3>
          {any && plus(place)}
        </header>
        {own}
        {plans}
        {!any &&
          (missing.includes(place) || salesSpace.skipped.includes(place)) &&
          empty(place, side)}
      </div>
    );
  };

  const channelNote = (a: Account): string =>
    a.lastOrderAt === null
      ? copy.map.waiting
      : a.ordersToday > 0
        ? interpolate(copy.map.todayLast, { n: a.ordersToday, at: when(a.lastOrderAt) })
        : interpolate(copy.page.lastAt, { at: when(a.lastOrderAt) });
  const helperNote = (cell: Cell, a: Account): string => {
    if (cell === 'products') return copy.map.products;
    if (!used.has(`${cell}:${a.id}`)) return copy.map.unused;
    return cell === 'shipping' ? copy.map.labels : issues(a);
  };
  const seller = channels.find((a) => helpers.get(a.id)?.includes('shipping:self'));
  const ownPlatform =
    seller?.platformType ??
    (salesSpace.plan.marketplaceLabels
      ? inPlace(list, 'sales').find((a) => a.capabilities.includes('ShippingProviderManager'))
          ?.platformType
      : undefined);

  const left = group(
    'sales',
    'in',
    cards(channelPiles, 'in', '', (a) => a.id, channelNote),
    inPlace(list, 'sales').length > 0
  );
  const right = columns.map(({ cell, piles }) => {
    const own = cards(
      piles,
      'out',
      `${cell}-`,
      (a) => `${cell}:${a.id}`,
      (a) => helperNote(cell, a)
    );
    if (cell === 'shipping' && ownPlatform) {
      const platform = platformName(ownPlatform);
      own.push(
        <div
          key="own"
          className={cx('m-node is-still', isDim('shipping:self') && 'is-dim')}
          data-out="shipping:self"
        >
          {frame('shipping:self')}
          <PlatformMark platformType={ownPlatform} big />
          <span>
            <b>{interpolate(copy.map.ownLabels, { platform })}</b>
            <small>{interpolate(copy.map.ownLabelsNote, { platform })}</small>
          </span>
        </div>
      );
    }
    return group(cell, 'out', own, own.length > 0);
  });

  /** What works is drawn over what does not, and the way being looked at over both. */
  const rank = (id: string): number => {
    if (lit.has(id)) return 2;
    const look = looks.get(id);
    return look?.soft || look?.cut ? 0 : 1;
  };

  return (
    <section className={cx('m-map', focus && 'has-focus')} aria-label={copy.map.label} ref={box}>
      <svg className="m-lines" width={size.width} height={size.height} aria-hidden="true">
        {[...lines]
          .sort((a, b) => rank(a.id) - rank(b.id))
          .map(({ id, d, part }) => {
            const look = looks.get(id);
            const whole = lit.has(id) || !(look?.soft || look?.cut);
            return (
              <path
                key={id}
                data-l={id}
                data-p={look?.platformType}
                d={whole ? d : part ?? d}
                className={cx(
                  look?.soft && 'is-soft',
                  turn.has(id)
                    ? 'is-way'
                    : isDim(id)
                      ? 'is-dim'
                      : lit.has(id) && (selected?.includes(':') ? 'is-lit' : 'is-near'),
                  look?.cut && 'is-cut',
                  page.born !== undefined && id.endsWith(page.born) && 'is-born'
                )}
              />
            );
          })}
        {lines
          .filter(({ id }) => turn.has(id))
          .map(({ id, d }) => (
            <path key={run + id} className="is-run" d={d} pathLength={1} style={at(id)} />
          ))}
      </svg>
      <div className="m-side" data-tour="space-connection">
        {left}
      </div>
      <div className="m-mid">
        <PackingCard frame={frame(PACKING)} />
        <div className="m-hub">
          <OpenLinkerSign />
        </div>
      </div>
      <div className="m-side">{right}</div>
    </section>
  );
}
