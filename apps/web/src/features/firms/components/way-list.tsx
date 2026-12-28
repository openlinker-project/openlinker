/**
 * Way List
 *
 * The same facts as the map, one row per way of an order.
 *
 * @module features/firms/components
 */
import { Fragment, useState, type ReactElement, type ReactNode } from 'react';
import { Button } from '@openlinker/ui';
import { OmsAttentionBadges, useOmsAttentionQuery } from '../../fulfillment-authority';
import { interpolate } from '../../../shared/i18n';
import { useFirmCopy } from '../hooks/use-firm-copy';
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
} from '../lib/firm-view';
import { cx, OpenLinkerSign, PlatformMark } from './bits';
import { askOf, Choose } from './choose';
import { useFirmsPage } from './firms-page-context';

const SHOWN = 4;

function RepairButton({ trouble }: { trouble: Trouble }): ReactElement | null {
  const page = useFirmsPage();
  const { copy, fault } = useFirmCopy();
  if (!page.canWrite) return null;
  const busy = page.repairing === trouble.account.id;
  return (
    <Button
      tone="primary"
      className="button--sm"
      disabled={busy}
      onClick={() => page.repair(trouble)}
    >
      {busy ? copy.faults.waiting : fault(trouble, page.firms, true).fix}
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
  const page = useFirmsPage();
  const { copy, platformName, when } = useFirmCopy();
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
        <button
          type="button"
          className="r-name"
          data-a={a.id}
          onClick={() => page.showDetails(a.id)}
        >
          <b>{a.name}</b>
          <PlatformMark platformType={a.platformType} />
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
          <b>{a.name}</b>
          <PlatformMark platformType={a.platformType} />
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
  const page = useFirmsPage();
  const texts = useFirmCopy();
  const { copy, still, answer, answerLine, when } = texts;
  const { firm, list } = page;
  const [account] = route.accounts;
  const words = copy.places[cell];
  const fixed = still(account, cell);
  const { by, none, note } = answer(list, account, cell);
  const broken = by.find(isBroken);
  const undecided = by.length === 0 && none === undefined;

  const plain = (text: string): ReactElement => (
    <span className="r-cell__b is-still">
      <span>{text}</span>
    </span>
  );
  const inside = (
    <>
      {by.length === 0 ? (
        <span>{none ?? copy.choose.pick}</span>
      ) : (
        by.map((a) => (
          <span key={a.id} className={cx(isBroken(a) && 'is-bad')}>
            {a.name}
            <PlatformMark platformType={a.platformType} />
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
    body = plain(fixed);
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
          firm.skipped.includes(cell)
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
  const { firm, actions } = useFirmsPage();
  const { copy } = useFirmCopy();
  return (
    <button
      type="button"
      className="c-link"
      onClick={() => void actions.updateFirm(firm.id, { skippedSteps: [...firm.skipped, place] })}
    >
      {copy.places[place].skip}
    </button>
  );
}

/** The way that is not there yet: the same row, asking. */
function AskRow({ none, lead }: { none: boolean; lead: Place | undefined }): ReactElement {
  const page = useFirmsPage();
  const { copy } = useFirmCopy();
  const box = (place: Place, className: string): ReactElement => {
    const words = copy.places[place];
    const here = place === 'sales' ? [] : inPlace(page.list, place);
    const skipped = page.firm.skipped.includes(place);
    return (
      <div className={cx(className, 'is-empty')} data-l={words.title}>
        {here.length > 0 ? (
          <span className="r-cell__b is-still">
            {here.map((a) => (
              <span key={a.id}>
                {a.name}
                <PlatformMark platformType={a.platformType} />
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
      <i className="r-in" />
      {none && CELLS.map((cell) => <Fragment key={cell}>{box(cell, 'r-cell')}</Fragment>)}
    </div>
  );
}

export function WayList(): ReactElement {
  const page = useFirmsPage();
  const { copy, platformName, count } = useFirmCopy();
  const { firm, list, matches } = page;
  const attention = useOmsAttentionQuery();
  const badges = (id: string): ReactNode => {
    const entries = attention.byConnectionId.get(id) ?? [];
    return entries.length > 0 && <OmsAttentionBadges entries={entries} compact />;
  };

  const shown = (a: Account): boolean => matches === null || matches.has(a.id);
  const routes = routesOf(list).filter((route) => route.accounts.some(shown));
  const missing = missingPlaces(firm, page.accounts);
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
  for (const item of matches === null ? waitingItems(firm) : []) {
    waiting.set(item.platformType, [...(waiting.get(item.platformType) ?? []), item]);
  }

  return (
    <>
      {(matches === null || !none) && (
        <section className="r-way" aria-label={copy.list.label}>
          <div className="r-bar" aria-hidden="true">
            <span>
              <OpenLinkerSign />
            </span>
          </div>
          <div className="r-row r-head">
            <span>{copy.places.sales.title}</span>
            <i />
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
              <i className="r-in" />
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
              <b>
                {items.length > 1
                  ? interpolate(copy.map.pileTitle, {
                      platform: platformName(platformType),
                      count: count(items.length, platformType),
                    })
                  : itemName(firm, items[0], page.platforms)}
              </b>
              <PlatformMark platformType={platformType} />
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
              <b className={cx(isBroken(a) && 'is-bad')}>{a.name}</b>
              <PlatformMark platformType={a.platformType} />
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
