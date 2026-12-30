/**
 * useFirmRows
 *
 * The firms as rows of the connections page: what each one needs, how its
 * orders go, and in which order they stand.
 *
 * @module features/firms/hooks
 */
import { useMemo } from 'react';
import { interpolate } from '../../../shared/i18n';
import {
  accountsOf,
  activityOf,
  fold,
  isSharedWith,
  missingPlaces,
  troublesOf,
  undecidedAccounts,
  waitingItems,
  type Account,
  type FirmView,
} from '../lib/firm-view';
import { useFirmCopy, type FirmCopy } from './use-firm-copy';

export interface FirmRowView {
  firm: FirmView;
  /** What the firm needs, in a few words. No text when it simply works. */
  need: { text: string; bad: boolean };
  activity: ReturnType<typeof activityOf>;
  /** The accounts the search found. */
  hits: Account[];
}

function needs(
  { copy, format, plural, platformName }: FirmCopy,
  firm: FirmView,
  accounts: readonly Account[]
): FirmRowView['need'] {
  const own = troublesOf(accountsOf(accounts, firm.id));
  const trouble = own.find(({ account }) => !isSharedWith(account, firm.id)) ?? own[0];
  if (trouble) {
    const { account, kind } = trouble;
    const words = isSharedWith(account, firm.id)
      ? copy.page.needsRepair
      : kind === 'login'
        ? copy.page.needsLogin
        : copy.page.needsData;
    const text = interpolate(words, {
      name: account.name,
      platform: platformName(account.platformType),
    });
    return {
      text: own.length > 1 ? interpolate(copy.page.withMore, { text, n: own.length - 1 }) : text,
      bad: true,
    };
  }
  if (firm.draft) return { text: '', bad: false };
  const missing = missingPlaces(firm, accounts);
  if (missing.length > 0) {
    const left = format.list(missing.map((place) => copy.places[place].left));
    return { text: interpolate(copy.page.missing, { list: left }), bad: false };
  }
  const waiting = waitingItems(firm).length;
  if (waiting > 0) return { text: interpolate(copy.page.toConnect, { n: waiting }), bad: false };
  const open = undecidedAccounts(firm, accounts).length;
  return { text: open > 0 ? plural(open, copy.page.toChoose) : '', bad: false };
}

export function useFirmRows(
  firms: readonly FirmView[],
  accounts: readonly Account[],
  query: string,
  /** The open firm stays in the list whatever is searched for. */
  openId: string | undefined
): FirmRowView[] {
  const texts = useFirmCopy();
  // Decided when a firm comes or goes, never while somebody works in the list:
  // the key is the set of firms, so what they need and sell may change under it.
  const known = firms
    .map((f) => f.id)
    .sort()
    .join();
  const order = useMemo(() => {
    const rank = (f: FirmView): number => {
      const need = needs(texts, f, accounts);
      return f.draft ? -2 : f.plan.guide ? -1 : need.bad ? 0 : need.text ? 1 : 2;
    };
    const today = (f: FirmView): number => activityOf(accountsOf(accounts, f.id)).today;
    return [...firms].sort((a, b) => rank(a) - rank(b) || today(b) - today(a)).map((f) => f.id);
  }, [known]);

  const wanted = fold(query.trim());
  return order
    .map((id) => firms.find((f) => f.id === id))
    .filter((f): f is FirmView => f !== undefined)
    .map((firm) => {
      const list = accountsOf(accounts, firm.id);
      return {
        firm,
        need: needs(texts, firm, accounts),
        activity: activityOf(list),
        hits: wanted ? list.filter((a) => fold(a.name).includes(wanted)) : [],
      };
    })
    .filter(
      ({ firm, hits }) =>
        !wanted ||
        firm.id === openId ||
        hits.length > 0 ||
        fold(texts.firmName(firm)).includes(wanted)
    );
}
