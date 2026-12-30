/**
 * Way List
 *
 * The same facts as the map, one row per way of an order.
 *
 * @module features/sales-spaces/components
 */
import { Fragment, useState, type ReactElement, type ReactNode } from 'react';
import { Button } from '@openlinker/ui';
import { OmsAttentionBadges, useOmsAttentionQuery } from '../../fulfillment-authority';
import { interpolate } from '../../../shared/i18n';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import {
  CELLS,
  channelsOf,
  fixedBy,
  inPlace,
  isBroken,
  itemName,
  missingPlaces,
  routesOf,
  troublesOf,
  unusedOf,
  waitingItems,
  type Account,
  type Cell,
  type Place,
  type Route,
  type Trouble,
} from '../lib/sales-space-view';
import { cx, PlatformMark } from './bits';
import { askOf, Choose } from './choose';
import { useSalesSpacesPage } from './sales-spaces-page-context';

const SHOWN = 4;

function RepairButton({ trouble }: { trouble: Trouble }): ReactElement | null {
  const page = useSalesSpacesPage();
  const { copy, fault } = useSalesSpaceCopy();
  if (!page.canWrite) return null;
  const busy = page.repairing === trouble.account.id;
  return (
    <Button
      tone="secondary"
      className="button--sm"
      disabled={busy}
      onClick={() => page.repair(trouble)}
    >
      {busy ? copy.faults.waiting : fault(trouble, page.salesSpaces, true).fix}
    </Button>
  );
}

/** The accounts a row is about. */
function From({
  route,
  attention,
}: {
  route: Route;
  attention: (id: string) => ReactNode;
}): ReactElement {
  const page = useSalesSpacesPage();
  const { copy, platformName, when } = useSalesSpaceCopy();
  const [all, setAll] = useState(false);
  const { accounts } = route;

  if (accounts.length === 1) {
    const [a] = accounts;
    const trouble = isBroken(a) ? troublesOf([a])[0] : undefined;
    const platform = platformName(a.platformType);
    const login = a.live === 'login';
    const broken = a.since
      ? interpolate(login ? copy.list.loginSince : copy.list.keySince, {
          platform,
          since: when(a.since),
        })
      : interpolate(login ? copy.list.login : copy.list.key, { platform });
    return (
      <div className="r-from">
        <PlatformMark platformType={a.platformType} big />
        <button
          type="button"
          className="r-name"
          data-a={a.id}
          onClick={() => page.showDetails(a.id)}
        >
          <b>{a.name}</b>
        </button>
        {trouble ? (
          <small className="is-bad">{broken}</small>
        ) : (
          <small>
            {a.live === 'off'
              ? copy.list.off
              : a.lastOrderAt === null
                ? copy.list.waiting
                : a.ordersToday > 0
                  ? interpolate(copy.map.todayLast, { n: a.ordersToday, at: when(a.lastOrderAt) })
                  : interpolate(copy.page.lastAt, { at: when(a.lastOrderAt) })}
          </small>
        )}
        {attention(a.id)}
        {trouble && <RepairButton trouble={trouble} />}
      </div>
    );
  }
  const shown = all || accounts.length <= SHOWN ? accounts : accounts.slice(0, SHOWN - 1);
  return (
    <div className="r-from r-from--many">
      {shown.map((a) => (
        <button
          key={a.id}
          type="button"
          className="r-name"
          data-a={a.id}
          onClick={() => page.showDetails(a.id)}
        >
          <PlatformMark platformType={a.platformType} />
          <b>{a.name}</b>
          {attention(a.id)}
          <small>
            {a.lastOrderAt === null
              ? copy.list.new
              : a.ordersToday > 0
                ? interpolate(copy.page.nToday, { n: a.ordersToday })
                : interpolate(copy.page.lastAt, { at: when(a.lastOrderAt) })}
          </small>
        </button>
      ))}
      {accounts.length > SHOWN && (
        <button type="button" className="c-link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all
            ? copy.list.collapse
            : interpolate(copy.page.andMore, { n: accounts.length - shown.length })}
        </button>
      )}
    </div>
  );
}

interface AnswerCellProps {
  route: Route;
  cell: Cell;
  /** The place is empty and this is the row that asks about it. */
  asks: boolean;
  /** The helper repaired from here: once per fault, on the first row it touches. */
  repairs: (accountId: string) => boolean;
}

function AnswerCell({ route, cell, asks, repairs }: AnswerCellProps): ReactElement {
  const page = useSalesSpacesPage();
  const texts = useSalesSpaceCopy();
  const { copy, still, alsoTo, answer, answerLine, when } = texts;
  const { salesSpace, list } = page;
  const [account] = route.accounts;
  const words = copy.places[cell];
  const fixed = still(account, cell);
  const { by, none, note } = answer(list, account, cell);
  const broken = by.find(isBroken);
  const undecided = by.length === 0 && none === undefined;

  const plain = (text: string, note?: string): ReactElement => (
    <span className="r-cell__b is-still">
      <span>{text}</span>
      {note && <small>{note}</small>}
    </span>
  );
  const inside = (
    <>
      {by.length === 0 ? (
        <span>{none ?? copy.choose.pick}</span>
      ) : (
        by.map((a) => (
          <span key={a.id} className={cx(isBroken(a) && 'is-bad')}>
            <PlatformMark platformType={a.platformType} />
            {a.name}
          </span>
        ))
      )}
      {by.length > 0 && !broken && (
        <small>{by.some((a) => a.live === 'off') ? copy.choose.off : none ?? note}</small>
      )}
      {broken && (
        <small className="is-bad">
          {broken.since
            ? interpolate(cell === 'shipping' ? copy.choose.noLabels : copy.choose.brokenSince, {
                since: when(broken.since),
              })
            : copy.choose.broken}
        </small>
      )}
    </>
  );

  let body: ReactElement;
  if (fixed !== null) {
    body = plain(fixed, cell === 'products' ? alsoTo(list, account) : undefined);
  } else if (undecided && inPlace(list, cell).length === 0) {
    body =
      asks && page.canWrite ? (
        <span className="r-cell__ask">
          <Button tone="secondary" className="button--sm" onClick={() => page.add(cell)}>
            {words.pick}
          </Button>
          <SkipButton place={cell} />
        </span>
      ) : (
        plain(
          salesSpace.skipped.includes(cell)
            ? cell === 'products'
              ? copy.choose.noShop
              : copy.choose.elsewhere
            : copy.choose.nothingYet
        )
      );
  } else if (!page.canWrite) {
    body = undecided ? plain(copy.panel.notChosen) : <span className="r-cell__b">{inside}</span>;
  } else {
    body = (
      <>
        <Choose accounts={route.accounts} cell={cell}>
          <button
            type="button"
            className={cx('r-cell__b', undecided && 'is-open')}
            aria-label={interpolate(copy.choose.change, {
              ask: askOf(texts, cell),
              answer: undecided ? copy.choose.notChosen : answerLine(list, account, cell),
            })}
          >
            {inside}
          </button>
        </Choose>
        {broken && repairs(broken.id) && <RepairButton trouble={troublesOf([broken])[0]} />}
      </>
    );
  }
  return (
    <div
      className={cx('r-cell', broken && 'is-cut', undecided && fixed === null && 'is-empty')}
      data-l={words.title}
    >
      {body}
    </div>
  );
}

function SkipButton({ place }: { place: Place }): ReactElement {
  const { salesSpace, actions } = useSalesSpacesPage();
  const { copy } = useSalesSpaceCopy();
  return (
    <button
      type="button"
      className="c-link"
      onClick={() =>
        void actions.updateSalesSpace(salesSpace.id, {
          skippedSteps: [...salesSpace.skipped, place],
        })
      }
    >
      {copy.places[place].skip}
    </button>
  );
}

/** The way that is not there yet: the same row, asking. */
function AskRow({ none, lead }: { none: boolean; lead: Place | undefined }): ReactElement {
  const page = useSalesSpacesPage();
  const { copy } = useSalesSpaceCopy();
  const box = (place: Place, className: string): ReactElement => {
    const words = copy.places[place];
    const here = place === 'sales' ? [] : inPlace(page.list, place);
    const skipped = page.salesSpace.skipped.includes(place);
    return (
      <div className={cx(className, 'is-empty')} data-l={words.title}>
        {here.length > 0 ? (
          <span className="r-cell__b is-still">
            {here.map((a) => (
              <span key={a.id}>
                <PlatformMark platformType={a.platformType} />
                {a.name}
              </span>
            ))}
            <small>{copy.list.waitsFirst}</small>
          </span>
        ) : (
          <span className="r-cell__ask">
            <b>{skipped ? words.skipped : words.ask}</b>
            {page.canWrite && (
              <>
                <Button
                  tone={lead === place ? 'primary' : 'secondary'}
                  className="button--sm"
                  onClick={() => page.add(place)}
                >
                  {words.pick}
                </Button>
                {!skipped && place !== 'sales' && <SkipButton place={place} />}
              </>
            )}
          </span>
        )}
      </div>
    );
  };
  return (
    <div className={cx('r-row r-row--ask', !none && 'is-more')}>
      {box('sales', 'r-from')}
      {none && CELLS.map((cell) => <Fragment key={cell}>{box(cell, 'r-cell')}</Fragment>)}
    </div>
  );
}

export function WayList(): ReactElement {
  const page = useSalesSpacesPage();
  const { copy, platformName, count } = useSalesSpaceCopy();
  const { salesSpace, list, matches } = page;
  const attention = useOmsAttentionQuery();
  const badges = (id: string): ReactNode => {
    const entries = attention.byConnectionId.get(id) ?? [];
    return entries.length > 0 && <OmsAttentionBadges entries={entries} compact />;
  };

  const shown = (a: Account): boolean => matches === null || matches.has(a.id);
  const routes = routesOf(list).filter((route) => route.accounts.some(shown));
  const missing = missingPlaces(salesSpace, page.accounts);
  const inRows = new Set(routes.flatMap((route) => route.accounts.map((a) => a.id)));
  const idle =
    matches === null
      ? unusedOf(list).filter((a) => channelsOf(list).length > 0 || a.live !== 'ok')
      : list.filter((a) => shown(a) && !inRows.has(a.id));

  const repairedFrom = new Map<string, string>();
  for (const { key, accounts } of routes) {
    for (const cell of CELLS) {
      if (fixedBy(accounts[0], cell) !== null) continue;
      for (const id of cellIds(accounts[0], cell)) {
        if (id && !repairedFrom.has(id) && isBroken(list.find((a) => a.id === id))) {
          repairedFrom.set(id, `${key}|${cell}`);
        }
      }
    }
  }
  const asker = (cell: Cell): string | undefined =>
    missing.includes(cell)
      ? routes.find(({ accounts }) => fixedBy(accounts[0], cell) === null)?.key
      : undefined;
  const asksSales = matches === null && missing.includes('sales');
  const none = routes.length === 0;

  const waiting = new Map<string, ReturnType<typeof waitingItems>>();
  for (const item of matches === null ? waitingItems(salesSpace) : []) {
    waiting.set(item.platformType, [...(waiting.get(item.platformType) ?? []), item]);
  }

  return (
    <>
      {(matches === null || !none) && (
        <section className="r-way" aria-label={copy.list.label}>
          <div className="r-row r-head">
            <span>{copy.places.sales.title}</span>
            {CELLS.map((cell) => (
              <span key={cell}>{copy.places[cell].title}</span>
            ))}
          </div>
          {routes.map((route) => (
            <div
              key={route.key}
              className={cx(
                'r-row',
                isBroken(route.accounts[0]) && 'is-cut',
                route.accounts[0].live === 'off' && 'is-off'
              )}
            >
              <From route={route} attention={badges} />
              {CELLS.map((cell) => (
                <AnswerCell
                  key={cell}
                  route={route}
                  cell={cell}
                  asks={asker(cell) === route.key}
                  repairs={(id) => repairedFrom.get(id) === `${route.key}|${cell}`}
                />
              ))}
            </div>
          ))}
          {(none || asksSales) && (
            <AskRow
              none={none}
              lead={
                none
                  ? missing.find((p) => p === 'sales' || p === 'products') ?? missing[0]
                  : 'sales'
              }
            />
          )}
        </section>
      )}
      {waiting.size > 0 && (
        <p className="r-idle">
          <span>{copy.list.toConnect}</span>
          {[...waiting].map(([platformType, items]) => (
            <button
              key={platformType}
              type="button"
              className="r-name"
              disabled={!page.canWrite}
              onClick={() => page.connect(items[0])}
            >
              <PlatformMark platformType={platformType} />
              <b>
                {items.length > 1
                  ? interpolate(copy.map.pileTitle, {
                      platform: platformName(platformType),
                      count: count(items.length),
                    })
                  : itemName(salesSpace, items[0], page.platforms)}
              </b>
            </button>
          ))}
        </p>
      )}
      {idle.length > 0 && (
        <div className="r-idle">
          {matches === null && <span>{copy.list.idle}</span>}
          {idle.map((a) => (
            <button
              key={a.id}
              type="button"
              className="r-name"
              data-a={a.id}
              onClick={() => page.showDetails(a.id)}
            >
              <PlatformMark platformType={a.platformType} />
              <b className={cx(isBroken(a) && 'is-bad')}>{a.name}</b>
              {a.live === 'off' && <small>{copy.choose.off}</small>}
              {badges(a.id)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function cellIds(account: Account, cell: Cell): (string | null | undefined)[] {
  const way = account.way;
  if (cell === 'products') return [way?.shop.connectionId];
  return cell === 'shipping'
    ? [way?.locker.connectionId, way?.courier.connectionId]
    : [way?.invoice.connectionId, way?.receipt.connectionId];
}
