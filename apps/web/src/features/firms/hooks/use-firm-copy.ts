/**
 * useFirmCopy
 *
 * The sentences about accounts that the map, the list, the bar and the panel
 * share, so one fact has one wording.
 *
 * @module features/firms/hooks
 */
import { useMemo } from 'react';
import {
  interpolate,
  useFormat,
  useMessages,
  usePlural,
  type Formatters,
  type Messages,
  type PluralFn,
  type ResolvedCopy,
} from '../../../shared/i18n';
import { usePlatforms } from '../../../shared/plugins';
import {
  answerTo,
  fixedBy,
  isBroken,
  isSharedWith,
  otherShops,
  type Account,
  type Cell,
  type FirmView,
  type Trouble,
} from '../lib/firm-view';

export interface Answer {
  by: Account[];
  /** Said instead of a connection: no shop, elsewhere, own labels. */
  none?: string;
  note?: string;
}

export interface FirmCopy {
  copy: ResolvedCopy<Messages['firms']>;
  plural: PluralFn;
  format: Formatters;
  /** A time for today, "yesterday" with a time, a date for anything older. */
  when: (iso: string) => string;
  firmName: (firm: FirmView) => string;
  platformName: (platformType: string) => string;
  /** "3 accounts", or "3 shops" for a platform that is counted so. */
  count: (n: number, platformType?: string) => string;
  names: (accounts: readonly Account[], limit?: number) => string;
  /** The answer that cannot be changed, in words. */
  still: (account: Account, cell: Cell) => string | null;
  /** The other shops that get the orders of this account, in words. */
  alsoTo: (list: readonly Account[], account: Account) => string | undefined;
  answer: (list: readonly Account[], account: Account, cell: Cell) => Answer;
  answerLine: (list: readonly Account[], account: Account, cell: Cell) => string;
  issues: (account: Account) => string;
  /** `own`: said on the firm's own part of the page, so the firm is not named. */
  fault: (
    trouble: Trouble,
    firms: readonly FirmView[],
    own: boolean
  ) => { title: string; text: string; fix: string };
}

export function useFirmCopy(): FirmCopy {
  const copy = useMessages('firms');
  const plural = usePlural();
  const format = useFormat();
  const platforms = usePlatforms();

  return useMemo(() => {
    const platform = (type: string): (typeof platforms)[number] | undefined =>
      platforms.find((p) => p.platformType === type);
    const platformName = (type: string): string =>
      platform(type)?.setupCard?.title ?? platform(type)?.displayName ?? type;
    const when = (iso: string): string => {
      const day = new Date(iso).toDateString();
      const now = new Date();
      if (day === now.toDateString()) return format.time(iso);
      now.setDate(now.getDate() - 1);
      return day === now.toDateString()
        ? interpolate(copy.page.yesterday, { time: format.time(iso) })
        : format.date(iso);
    };
    const firmName = (firm: FirmView): string => firm.name ?? copy.page.myFirm;
    const count = (n: number, type?: string): string =>
      plural(
        n,
        type !== undefined && platform(type)?.setupCard?.tile?.counts === 'shops'
          ? copy.counts.shops
          : copy.counts.accounts
      );
    const names = (accounts: readonly Account[], limit = 5): string =>
      accounts.length > limit ? count(accounts.length) : format.list(accounts.map((a) => a.name));
    const issues = (account: Account): string =>
      account.issues === 'auto-on-paid'
        ? copy.map.whenPaid
        : account.issues === 'auto-on-shipped'
          ? copy.map.whenShipped
          : copy.map.byHand;

    const still = (account: Account, cell: Cell): string | null => {
      const by = fixedBy(account, cell);
      if (by === null) return null;
      if (cell === 'products') return copy.choose.fromShop;
      return by === 'shop'
        ? copy.choose.inShopPanel
        : interpolate(copy.choose.inPanel, { platform: platformName(account.platformType) });
    };

    const alsoTo = (list: readonly Account[], account: Account): string | undefined => {
      const shops = otherShops(list, account);
      return shops.length > 0 && account.way?.orders.onlyToShop === false
        ? interpolate(copy.choose.alsoTo, { names: format.list(shops.map((a) => a.name)) })
        : undefined;
    };

    const answer = (list: readonly Account[], account: Account, cell: Cell): Answer => {
      const of = (id: string | undefined): Account | undefined => list.find((a) => a.id === id);
      const byRules = { by: [], none: copy.choose.byRules };
      if (cell === 'products') {
        const chosen = answerTo(account, 'shop');
        const shop = of(chosen);
        if (shop) return { by: [shop], note: alsoTo(list, account) ?? copy.choose.productsNote };
        return { by: [], none: chosen === 'none' ? copy.choose.noShop : undefined };
      }
      if (cell === 'shipping') {
        const [locker, courier] = [answerTo(account, 'locker'), answerTo(account, 'courier')];
        if (locker === 'self' || courier === 'self') {
          const other = of(locker === 'self' ? courier : locker);
          const own = interpolate(copy.map.ownLabels, {
            platform: platformName(account.platformType),
          });
          return { by: other ? [other] : [], none: own };
        }
        const [box, van] = [of(locker), of(courier)];
        const lockers =
          (box && platform(box.platformType)?.setupCard?.tile?.parcelLockers) === true;
        if (box && van) {
          if (box.id === van.id) {
            return {
              by: [box],
              note: lockers ? copy.choose.lockersAndCourier : copy.choose.pointsAndCourier,
            };
          }
          return {
            by: [box, van],
            note: lockers ? copy.choose.lockersInOrder : copy.choose.inOrder,
          };
        }
        if (box)
          return { by: [box], note: lockers ? copy.choose.onlyLockers : copy.choose.onlyPoints };
        if (van) return { by: [van], note: copy.choose.onlyCourier };
        if (locker === 'rules' || courier === 'rules') return byRules;
        return { by: [], none: locker || courier ? copy.choose.elsewhere : undefined };
      }
      const [invoice, receipt] = [answerTo(account, 'invoice'), answerTo(account, 'receipt')];
      const by = [...new Set([of(invoice), of(receipt)])].filter(
        (a): a is Account => a !== undefined
      );
      if (by.length > 0) return { by, note: issues(by[0]) };
      if (invoice === 'rules' || receipt === 'rules') return byRules;
      return { by: [], none: invoice || receipt ? copy.choose.noDocuments : undefined };
    };

    const answerLine = (list: readonly Account[], account: Account, cell: Cell): string => {
      const fixed = still(account, cell);
      if (fixed !== null) return fixed;
      const { by, none } = answer(list, account, cell);
      return by.length > 0 ? format.list(by.map((a) => a.name)) : none ?? copy.panel.notChosen;
    };

    const fault = (
      { account, kind }: Trouble,
      firms: readonly FirmView[],
      own: boolean
    ): { title: string; text: string; fix: string } => {
      const name = platformName(account.platformType);
      const owner = firms.find((f) => f.id === account.firmId);
      const who =
        !own && firms.length > 1 && owner ? `${firmName(owner)}, ${account.name}` : account.name;
      if (kind === 'no-firm') {
        return {
          title: interpolate(copy.faults.noFirm, { name: account.name }),
          text: copy.faults.noFirmText,
          fix: copy.faults.fixFirm,
        };
      }
      const title =
        kind === 'key' && who === name
          ? interpolate(copy.faults.keyPlain, { platform: name })
          : interpolate(kind === 'login' ? copy.faults.login : copy.faults.key, {
              who,
              platform: name,
            });
      const effects = account.trouble?.effects ?? [];
      const stops = effects.includes('orders-not-fetched')
        ? copy.faults.sinceOrders
        : effects.includes('labels-not-printed')
          ? copy.faults.sinceLabels
          : copy.faults.sinceAccount;
      const hit = firms.filter((f) => account.trouble?.firmIds.includes(f.id));
      const withAffected = (text: string): string =>
        hit.length < 2
          ? text
          : hit.length > 3
            ? interpolate(copy.faults.withAffectsN, { text, n: hit.length })
            : interpolate(copy.faults.withAffects, { text, list: format.list(hit.map(firmName)) });
      const text =
        account.since === null
          ? copy.faults.never
          : withAffected(interpolate(stops, { since: when(account.since) }));
      return {
        title,
        text,
        fix:
          kind === 'login'
            ? interpolate(copy.faults.fixLogin, { platform: name })
            : copy.faults.fixKey,
      };
    };

    return {
      copy,
      plural,
      format,
      when,
      firmName,
      platformName,
      count,
      names,
      still,
      alsoTo,
      answer,
      answerLine,
      issues,
      fault,
    };
  }, [copy, plural, format, platforms]);
}

/** One line under an option of a choice. */
export function optionNote(
  { choose }: ResolvedCopy<Messages['firms']>,
  account: Account,
  firmId: string
): string | undefined {
  if (isBroken(account)) return choose.broken;
  if (account.live === 'off') return choose.off;
  return isSharedWith(account, firmId) ? choose.ourContract : undefined;
}
