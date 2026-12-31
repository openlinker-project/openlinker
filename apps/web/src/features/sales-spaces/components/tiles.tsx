/**
 * Tiles
 *
 * Every platform as a checkbox with a number of accounts. Ticking connects
 * nothing: what is ticked gets its wizard later, one after another.
 *
 * @module features/sales-spaces/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Chip } from '@openlinker/ui';
import { interpolate, renderRich, useMessages } from '../../../shared/i18n';
import { findPlatformAdapter, useAdaptersQuery } from '../../adapters';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import { useInBackground } from '../hooks/use-in-background';
import {
  JOB_OF,
  JOBS,
  abilitiesOf,
  accountsOf,
  connectedIn,
  isProductsOnly,
  platformsFor,
  tick,
  waitingItems,
  type Account,
  type Place,
  type TilePlatform,
} from '../lib/sales-space-view';
import { cx, PlatformMark, Tick } from './bits';
import { useSalesSpacesPage } from './sales-spaces-page-context';

interface TileProps {
  on: boolean;
  platformType?: string;
  name: string;
  text?: string;
  tag?: string;
  disabled?: boolean;
  onFlip: () => void;
  children?: ReactElement | false;
}

function Tile({
  on,
  platformType,
  name,
  text,
  tag,
  disabled,
  onFlip,
  children,
}: TileProps): ReactElement {
  return (
    <div className={cx('t-tile', platformType === undefined && 't-none', on && 'is-on')}>
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        className="t-pick"
        disabled={disabled}
        onClick={onFlip}
      >
        {platformType && <PlatformMark platformType={platformType} big />}
        <span>
          <b>{name}</b>
          {text && <small>{text}</small>}
          {tag && <i className="c-tag">{tag}</i>}
        </span>
        <i className="t-box__tick" aria-hidden="true">
          {on && <Tick />}
        </i>
      </button>
      {children}
    </div>
  );
}

const MINUS = '\u2212';
/** Holds the line of a text that is still being read, so the tile does not jump. */
const BLANK = '\u00a0';

/** Unique within one plan; `crypto.randomUUID` is missing on an install without https. */
const newId = (): string => `i${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export interface TilesProps {
  /** A step of the guide; without it, every platform with a filter. */
  step?: Place;
}

export function Tiles({ step }: TilesProps): ReactElement {
  const page = useSalesSpacesPage();
  const inBackground = useInBackground();
  const { data: adapters } = useAdaptersQuery();
  const { copy, count, format, platformName } = useSalesSpaceCopy();
  const { advanced } = useMessages('connections').platformPicker;
  const { salesSpace, platforms, actions, accounts } = page;
  const mine = accountsOf(accounts, salesSpace.id);
  const waiting = waitingItems(salesSpace);
  const job = step ? JOB_OF[step] : page.job;
  // Answering must not move the page on: the step stays until "Next".
  const stay = step ? { step } : {};
  const save = (change: Parameters<typeof page.changeSalesSpace>[0]): void =>
    page.changeSalesSpace({ ...change, plan: { ...change.plan, ...stay } });

  const labels = job === null || job === 'labels';
  const contracts = labels
    ? accounts.filter((a) => a.salesSpaceId === null && a.places.includes('shipping'))
    : [];
  // A marketplace that sells its own labels, connected or ticked.
  const ownLabels = labels
    ? platforms.find(
        (p) =>
          p.tile.place === 'sales' &&
          p.tile.jobs.labels !== undefined &&
          (mine.some((a) => a.platformType === p.platformType) ||
            waiting.some((item) => item.platformType === p.platformType))
      )
    : undefined;
  const answersShipping = salesSpace.skipped.filter((place) => place !== 'shipping');
  const takeProductsFrom = async (shop: Account): Promise<void> => {
    save({ skipped: salesSpace.skipped.filter((place) => place !== 'products') });
    await actions.useForProducts(shop.id, shop.capabilities);
    // What has only one possible answer is not asked.
    if (connectedIn(mine, 'products').length > 0) return;
    const open = connectedIn(mine, 'sales').filter(
      (a) => a.id !== shop.id && a.way?.shop.by === 'not-chosen'
    );
    if (open.length > 0)
      await actions.choose(
        open.map((a) => a.id),
        { shop: shop.id }
      );
  };
  const does = (p: TilePlatform): string => {
    const able = findPlatformAdapter(adapters, p.platformType)?.supportedCapabilities ?? [];
    const text = format.list(abilitiesOf(able).map((ability) => copy.tiles.short[ability]));
    return text === '' ? BLANK : text.charAt(0).toUpperCase() + text.slice(1);
  };

  return (
    <div className="t-box">
      {!step && (
        <div className="t-filter" role="group" aria-label={copy.tiles.filter}>
          <Chip active={job === null} onClick={() => page.setJob(null)}>
            {copy.tiles.all}
          </Chip>
          {JOBS.map((j) => (
            <Chip key={j} active={job === j} onClick={() => page.setJob(j)}>
              {copy.tiles.jobs[j]}
            </Chip>
          ))}
        </div>
      )}
      <div
        className="t-grid"
        role="group"
        aria-label={step ? copy.places[step].ask : copy.tiles.platforms}
      >
        {contracts.map((a) => {
          const on = a.sharedWithSalesSpaceIds.includes(salesSpace.id);
          return (
            <Tile
              key={a.id}
              on={on}
              platformType={a.platformType}
              name={a.name}
              text={a.live === 'ok' ? copy.tiles.ours : copy.tiles.oursBroken}
              onFlip={() => {
                inBackground(
                  on ? actions.detach(a.id, salesSpace.id) : actions.share(a.id, salesSpace.id)
                );
                if (!on) save({ skipped: answersShipping });
              }}
            />
          );
        })}
        {ownLabels && (
          <Tile
            on={salesSpace.plan.marketplaceLabels}
            platformType={ownLabels.platformType}
            name={interpolate(copy.map.ownLabels, { platform: ownLabels.name })}
            text={interpolate(copy.tiles.ownLabels, { platform: ownLabels.name })}
            onFlip={() => {
              const on = !salesSpace.plan.marketplaceLabels;
              save({ plan: { marketplaceLabels: on }, skipped: answersShipping });
              // Accounts connected before the answer get it now; later ones get it as they connect.
              const open = mine.filter(
                (a) =>
                  a.platformType === ownLabels.platformType && a.way?.courier.by === 'not-chosen'
              );
              if (on && open.length > 0) {
                inBackground(
                  actions.choose(
                    open.map((a) => a.id),
                    { locker: 'self', courier: 'self' }
                  )
                );
              }
            }}
          />
        )}
        {step === 'products' &&
          connectedIn(mine, 'sales')
            .filter(
              (a) =>
                !a.places.includes('products') &&
                platforms.find((p) => p.platformType === a.platformType)?.tile.place === 'products'
            )
            .map((a) => (
              <Tile
                key={a.id}
                on={false}
                platformType={a.platformType}
                name={a.name}
                text={copy.tiles.alsoProducts}
                onFlip={() => inBackground(takeProductsFrom(a))}
              />
            ))}
        {platformsFor(platforms, job).map((p) => {
          const productsOnly = step === 'products' && p.tile.separateProducts === true;
          const n = waiting.filter(
            (item) =>
              item.platformType === p.platformType &&
              isProductsOnly(item, p) === productsOnly &&
              (!step || item.roles.includes(step))
          ).length;
          const have = mine.filter(
            (a) =>
              a.platformType === p.platformType &&
              (p.tile.separateProducts !== true || a.places.includes('products') === productsOnly)
          ).length;
          const setCount = (next: number): void =>
            save(tick(salesSpace, p, next, step, platforms, newId));
          return (
            <Tile
              key={p.platformType}
              on={n > 0}
              platformType={p.platformType}
              name={p.name}
              text={job ? p.tile.jobs[job] : does(p)}
              tag={have > 0 ? interpolate(copy.tiles.have, { count: count(have) }) : undefined}
              onFlip={() => setCount(n > 0 ? 0 : 1)}
            >
              {n > 0 && (
                <div className="t-count">
                  <button
                    type="button"
                    aria-label={interpolate(copy.tiles.minus, {
                      platform: platformName(p.platformType),
                    })}
                    onClick={() => setCount(n - 1)}
                  >
                    {MINUS}
                  </button>
                  <span aria-live="polite">
                    {have > 0 ? interpolate(copy.tiles.more, { count: n }) : count(n)}
                  </span>
                  <button
                    type="button"
                    aria-label={interpolate(copy.tiles.plus, {
                      platform: platformName(p.platformType),
                    })}
                    onClick={() => setCount(n + 1)}
                  >
                    +
                  </button>
                </div>
              )}
            </Tile>
          );
        })}
        {step && step !== 'sales' && connectedIn(mine, step).length === 0 && (
          <Tile
            on={salesSpace.skipped.includes(step)}
            name={copy.places[step].skip}
            text={copy.places[step].why}
            onFlip={() => {
              if (salesSpace.skipped.includes(step)) {
                save({ skipped: salesSpace.skipped.filter((place) => place !== step) });
                return;
              }
              // Skipping takes back what was ticked for this step, and nothing else.
              const items = salesSpace.plan.items.flatMap((item) => {
                if (item.connectionId !== undefined || !item.roles.includes(step)) return [item];
                const roles = item.roles.filter((role) => role !== step);
                return roles.length > 0 ? [{ ...item, roles }] : [];
              });
              save({
                skipped: [...salesSpace.skipped, step],
                plan: { items, ...(step === 'shipping' ? { marketplaceLabels: false } : {}) },
              });
            }}
          />
        )}
      </div>
      <p className="t-raw">
        {renderRich(advanced, {
          link: (text) => (
            <Link className="c-link" to="/connections/new/advanced">
              {text}
            </Link>
          ),
        })}
      </p>
    </div>
  );
}
